import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const panel = readFileSync(new URL('../components/chat/side-story-panel.tsx', import.meta.url), 'utf8');

test('side-story list, create and detail share a non-shrinking header below the phone safe area', () => {
    const start = panel.indexOf('<header');
    const end = panel.indexOf('</header>', start);
    assert.ok(start >= 0 && end > start);
    assert.equal(panel.match(/<header\b/g)?.length, 1);
    const header = panel.slice(start, end);
    assert.match(header, /\bshrink-0\b/);
    assert.match(header, /paddingTop:\s*"calc\(var\(--page-header-safe-top, 48px\) \+ 12px\)"/);
    assert.match(header, /active\?\.title/);
    assert.match(header, /creating \? "新建番外" : "独立番外"/);
    assert.ok(panel.indexOf('{active ? <>', end) > end);
});

test('side-story composer lets the input shrink without wrapping action labels', () => {
    assert.match(panel, /<textarea className=\{field \+ " min-w-0 flex-1"\}/);
    assert.equal(panel.match(/className=\{action \+ " shrink-0 whitespace-nowrap"\}/g)?.length, 2);
});
