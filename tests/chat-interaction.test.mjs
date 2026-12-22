import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { replaceCharacterAvatar } from '../lib/chat-avatar.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const chat = read('components/chat/chat-room.tsx');
const settings = read('components/chat/chat-settings-panel.tsx');
const bindings = read('components/settings/binding-manager.tsx');
const css = read('styles/chat.css');

test('avatar changes only the selected character, preserving persona, timestamps, and other roles', () => {
    const a = Object.freeze({ id: 'a', avatar: 'old-a', name: '白白', persona: 'fixture', updatedAt: 100, worldId: 'world-a' });
    const b = Object.freeze({ id: 'b', avatar: 'old-b', name: '黑黑', updatedAt: 200 });
    const result = replaceCharacterAvatar([a, b], 'a', 'data:image/webp;base64,fixture');
    assert.deepEqual(result[0], { ...a, avatar: 'data:image/webp;base64,fixture' });
    assert.equal(result[1], b);
    assert.equal(a.avatar, 'old-a');
    assert.deepEqual(replaceCharacterAvatar([a, b], 'missing', 'new'), [a, b]);
});

test('chat binding entry reuses actual binding manager and keeps global and role scopes distinct', () => {
    assert.match(settings, /<BindingManager initialCharacterId=\{characterId\} embedded \/>/);
    assert.match(settings, /setBindingTarget\(\{ characterId: c.id \}\)/);
    assert.match(settings, /setBindingTarget\(\{\}\)/);
    assert.match(bindings, /initialCharacterId \? "character" : "global"/);
    assert.match(bindings, /if \(!isLoaded \|\| embedded\) return/);
    assert.match(bindings, /initialCharacterId \? null : \(\) => \(\) =>/);
    assert.match(bindings, /<CharacterVoiceSettings/);
});

test('avatar is a per-message thought trigger with outside dismissal and custom panels intact', () => {
    assert.doesNotMatch(chat, /className="chat-monologue-heart/);
    assert.match(chat, /if \(hasFoldedPanel && activeMessageId !== msg.id\) setExpandedThinkingId\(msg.id\)/);
    assert.match(chat, /hasFoldedPanel && expandedMonologueId === msg.id && wrapperRef.current && createPortal/);
    assert.match(chat, /className="modal-overlay chat-thought-overlay"[^\n]+setExpandedThinkingId\(null\)/);
    assert.match(chat, /className="chat-thought-popover" onClick=\{e => e.stopPropagation\(\)\}/);
    assert.match(chat, /<CustomStatusFrame html=\{statusRegionCfg.renderHtml\} raw=\{renderMsg.statusPanel\}/);
    assert.match(css, /data-consecutive[^\n]+data-has-thought/);
});

test('online and offline reasoning trigger preserve text, translation and dismissal', () => {
    assert.equal((chat.match(/className="chat-reasoning-trigger"/g) ?? []).length, 2);
    assert.doesNotMatch(chat, /<Clock[^\n]+chat-reasoning-trigger-icon/);
    assert.match(chat, /onClick=\{handleTranslateReasoning\}/);
    assert.match(chat, /setReasoningSheetText\(null\)/);
});
