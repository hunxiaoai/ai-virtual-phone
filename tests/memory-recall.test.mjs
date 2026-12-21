// Real retrieval and keyword/vector ranking with isolated storage and embedding transport.
// Run: node --test tests/memory-recall.test.mjs (Node 24+)
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test, beforeEach } from 'node:test';

const fixture = globalThis.__memoryRecallFixture = {};
const hooks = registerHooks({
    resolve(specifier, context, next) {
        if (context.parentURL?.endsWith('/lib/memory-service.ts') && specifier.startsWith('./')) {
            if (specifier === './memory-embedding') return next('./memory-embedding.ts', context);
            const modules = {
                './memory-storage': 'export const loadMemoryEntriesByType = async (id, type) => f.entries.filter(e => e.characterId === id && e.type === type);',
                './settings-storage': 'export const resolveAuxiliaryApiConfig = () => { if (f.failConfig) throw Error("config error"); return f.api; };',
                './token-counter': 'export const estimateTokens = s => Math.ceil(s.length / 2);',
            };
            if (modules[specifier]) return {
                url: 'data:text/javascript,' + encodeURIComponent('const f = globalThis.__memoryRecallFixture;\n' + modules[specifier]),
                shortCircuit: true,
            };
        }
        if (context.parentURL?.endsWith('/lib/memory-embedding.ts') && specifier === './api-helpers') {
            return {
                url: 'data:text/javascript,' + encodeURIComponent('export const determineBaseUrl = () => "https://mock.invalid/v1"; export const buildRequestHeaders = () => ({});'),
                shortCircuit: true,
            };
        }
        return next(specifier, context);
    },
});
const { retrieveMemoriesForPrompt, retrieveCoreMemoriesForPrompt } = await import('../lib/memory-service.ts');
hooks.deregister();

const entry = (id, content, extra = {}) => ({
    id, characterId: 'a', type: 'long_term', content, importance: 0.5,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    sourceApp: 'chat', ...extra,
});
const config = (budget = 50, vector = true) => ({
    longTermTokenBudget: budget, coreMemoryTokenBudget: budget, vectorRecallEnabled: vector,
});
const cost = e => Math.ceil(e.content.length / 2) + 4;
const get = (query, budget, vector) => retrieveMemoriesForPrompt('a', query, config(budget, vector));
const originalFetch = globalThis.fetch;
beforeEach(() => {
    fixture.entries = [];
    fixture.api = { provider: 'OpenAI', apiKey: 'test-only' };
    fixture.failConfig = false;
    fixture.calls = 0;
    fixture.response = [1, 0];
    globalThis.fetch = async url => {
        assert.equal(url, 'https://mock.invalid/v1/embeddings');
        fixture.calls++;
        if (fixture.response === null) throw Error('simulated network failure');
        return { ok: true, json: async () => ({ data: [{ embedding: fixture.response }] }) };
    };
});
process.on('exit', () => { globalThis.fetch = originalFetch; });

test('empty new chapter retrieves existing long-term memories with no embedding request', async () => {
    fixture.entries = [entry('old', '约定去马场', { embedding: [1, 0] })];
    assert.deepEqual(await get('', 30), fixture.entries);
    assert.equal(fixture.calls, 0);
});
test('empty query above budget uses newest fitting memory without network', async () => {
    const old = entry('old', '旧约定'), recent = entry('recent', '新约定', { createdAt: '2026-02-01' });
    fixture.entries = [old, recent];
    assert.deepEqual(await get('  ', cost(recent)), [recent]);
    assert.equal(fixture.calls, 0);
});
test('within budget and zero budget avoid embedding; roles stay isolated', async () => {
    const own = entry('own', '白马', { embedding: [1, 0] });
    fixture.entries = [own, entry('other', '白马', { characterId: 'b' })];
    assert.deepEqual(await get('白马', 50), [own]);
    assert.deepEqual(await get('白马', 0), []);
    assert.equal(fixture.calls, 0);
});
test('oversized newest memory does not block shorter memories', async () => {
    const small = entry('small', '要去马场');
    fixture.entries = [small, entry('huge', '长'.repeat(100), { createdAt: '2026-02-01' })];
    assert.deepEqual(await get('', cost(small)), [small]);
});
test('oversized active core does not block smaller core memories', async () => {
    const small = entry('small', '关系确认', { type: 'core' });
    fixture.entries = [entry('huge', '长'.repeat(100), { type: 'core', metadata: { active: true } }), small];
    assert.deepEqual(await retrieveCoreMemoriesForPrompt('a', config(cost(small))), [small]);
});
test('keyword-related unembedded memory is eligible despite existing vectors', async () => {
    const fresh = entry('fresh', 'Maeve 白马');
    const indexed = entry('indexed', '公司开会', { embedding: [1, 0] });
    fixture.entries = [indexed, fresh];
    assert.deepEqual(await get('Maeve 白马', cost(fresh)), [fresh]);
    assert.equal(fixture.calls, 1);
});
test('incompatible and invalid vectors fall back to keyword matching', async () => {
    const best = entry('best', '生日礼物', { embedding: [1, 0, 0] });
    fixture.entries = [
        entry('invalid', '无关内容', { embedding: [NaN, 0] }),
        entry('valid', '会议工作', { embedding: [1, 0] }),
        best,
    ];
    assert.deepEqual(await get('生日礼物', cost(best)), [best]);
});
test('disabled vector recall prioritizes older matching Chinese memory', async () => {
    const old = entry('old', '马场认领白马');
    fixture.entries = [old, entry('new', '今日会议结束', { createdAt: '2026-02-01' })];
    assert.deepEqual(await get('白马 马场', cost(old), false), [old]);
    assert.equal(fixture.calls, 0);
});
test('configuration and transport failures fall back instead of losing memories', async () => {
    const old = entry('old', '马场认领白马', { embedding: [1, 0] });
    fixture.entries = [old, entry('new', '今日会议结束', { embedding: [0, 1], createdAt: '2026-02-01' })];
    fixture.failConfig = true;
    assert.deepEqual(await get('马场 白马', cost(old)), [old]);
    fixture.failConfig = false;
    fixture.response = null;
    assert.deepEqual(await get('马场 白马', cost(old)), [old]);
    assert.equal(fixture.calls, 1);
});
test('compatible vectors still rank by relevance and token budget is respected', async () => {
    const irrelevant = entry('other', '无关会议', { embedding: [0, 1] });
    const best = entry('best', '相关经历', { embedding: [1, 0] });
    fixture.entries = [irrelevant, best];
    const result = await get('query', cost(best));
    assert.deepEqual(result, [best]);
    assert.ok(result.reduce((n, e) => n + cost(e), 0) <= cost(best));
});
