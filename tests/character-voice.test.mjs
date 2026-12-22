import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { applyCharacterVoiceOverride, setCharacterVoiceOverride } from '../lib/character-voice.ts';
import { voiceOptionsForConfig } from '../lib/voice-options.ts';

const shared = Object.freeze({ id: 'mini', provider: 'Minimax', apiKey: 'fixture-only', defaultVoice: 'male-qn-qingse', enableTTS: true, enableSTT: true, customVoices: [{ id: 'paid-a', name: 'A voice' }, { id: 'paid-b', name: 'B voice' }], speechSpeed: 0.9 });
const other = Object.freeze({ id: 'openai', provider: 'OpenAI', defaultVoice: 'alloy', apiKey: 'fixture-only', enableTTS: true });
const binding = id => ({ characterId: id, defaults: {}, appOverrides: {} });
const a = setCharacterVoiceOverride(binding('a'), shared.id, '  paid-a  ');
const b = setCharacterVoiceOverride(binding('b'), shared.id, 'paid-b');
const bindings = { globalDefaults: { voiceConfigId: shared.id }, characterBindings: [a, b, binding('c')] };

test('roles sharing one API config can choose different paid voices without mutating that config', () => {
    const av = applyCharacterVoiceOverride(shared, bindings, 'a');
    const bv = applyCharacterVoiceOverride(shared, bindings, 'b');
    assert.equal(av.defaultVoice, 'paid-a');
    assert.equal(bv.defaultVoice, 'paid-b');
    assert.equal(shared.defaultVoice, 'male-qn-qingse');
    assert.equal(av.apiKey, shared.apiKey);
    assert.equal(av.speechSpeed, shared.speechSpeed);
    assert.equal(av.customVoices, shared.customVoices);
    assert.equal(applyCharacterVoiceOverride(shared, bindings, 'c'), shared);
    assert.equal(applyCharacterVoiceOverride(shared, bindings, 'unknown'), shared);
});

test('override is scoped to the actual API profile; changing API then returning preserves both choices', () => {
    assert.equal(applyCharacterVoiceOverride(other, bindings, 'a'), other);
    const updated = setCharacterVoiceOverride(a, other.id, 'onyx');
    const next = { ...bindings, characterBindings: [updated, b] };
    assert.equal(applyCharacterVoiceOverride(other, next, 'a').defaultVoice, 'onyx');
    assert.equal(applyCharacterVoiceOverride(shared, next, 'a').defaultVoice, 'paid-a');
    assert.deepEqual(a.voiceOverrides, { mini: 'paid-a' });
});

test('reset restores inherited default only for selected role and API; survives JSON persistence', () => {
    const both = setCharacterVoiceOverride(a, other.id, 'onyx');
    const reset = setCharacterVoiceOverride(both, shared.id, '  ');
    const next = JSON.parse(JSON.stringify({ ...bindings, characterBindings: [reset, b] }));
    assert.equal(applyCharacterVoiceOverride(shared, next, 'a'), shared);
    assert.equal(applyCharacterVoiceOverride(other, next, 'a').defaultVoice, 'onyx');
    assert.equal(applyCharacterVoiceOverride(shared, next, 'b').defaultVoice, 'paid-b');
    assert.deepEqual(reset.defaults, a.defaults);
    assert.deepEqual(reset.appOverrides, a.appOverrides);
});

test('voice picker includes synchronized purchased voices and original built-in catalog without duplicates', () => {
    const options = voiceOptionsForConfig(shared);
    assert.ok(options.some(item => item.id === 'paid-a' && item.name === 'A voice'));
    assert.ok(options.some(item => item.id === 'male-qn-qingse'));
    assert.equal(options.filter(item => item.id === 'paid-a').length, 1);
    assert.ok(!voiceOptionsForConfig(other).some(item => item.id === 'paid-a'));
});

globalThis.__voiceFixture = { bindings, configs: [shared, other] };
const hooks = registerHooks({
    resolve(specifier, context, next) {
        if (context.parentURL?.endsWith('/lib/tts-service.ts')) {
            if (specifier === './character-voice') return next(specifier + '.ts', context);
            if (specifier === './settings-storage') return {
                url: 'data:text/javascript,' + encodeURIComponent(
                    'const f = globalThis.__voiceFixture; export const loadBindingConfig=()=>f.bindings, loadVoiceConfigs=()=>f.configs, resolveBinding=(config,id,app)=>app==="vn"?{voiceConfigId:"openai"}:id==="unbound"?{}:config.globalDefaults;'
                ), shortCircuit: true,
            };
        }
        return next(specifier, context);
    },
});
const { resolveVoiceConfig, synthesizeSpeech } = await import('../lib/tts-service.ts');
hooks.deregister();

test('native speech resolution produces the correct actual MiniMax request for each character', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, init) => {
        requests.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ data: { audio: '0102' } }), { status: 200 });
    };
    try {
        for (const id of ['a', 'b', 'c']) {
            const voice = resolveVoiceConfig(id);
            const blob = await synthesizeSpeech('hello', voice);
            assert.equal(blob.type, 'audio/mpeg');
        }
        assert.deepEqual(requests.map(({body}) => body.voice_setting.voice_id), ['paid-a', 'paid-b', 'male-qn-qingse']);
        assert.ok(requests.every(({body}) => body.voice_setting.speed === 0.9));
        assert.ok(requests.every(({url}) => url.endsWith('/t2a_v2')));
        assert.equal(resolveVoiceConfig('a', 'vn').defaultVoice, 'alloy');
        assert.equal(resolveVoiceConfig('unbound'), null);
    } finally {
        globalThis.fetch = originalFetch;
    }
});
