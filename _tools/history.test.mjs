import test from 'node:test';
import assert from 'node:assert/strict';
import { presetHistory } from '../js/history.js';

function fixture() {
    const view = new EventTarget();
    view.location = new URL('https://example.org/memory.html?example=ranking');
    view.history = {
        replaceState(state, title, url) {
            assert.equal(state, null);
            view.location = new URL(url, view.location);
        }
    };
    const restored = [];
    const replace = presetHistory(() => restored.push(view.location.search), view);
    const visit = (url, type = 'popstate') => {
        view.location = new URL(url, view.location);
        view.dispatchEvent(new Event(type));
    };
    return { restored, replace, visit };
}

test('section links, Back and a cached return keep edits to the same example', () => {
    const { restored, visit } = fixture();
    visit('#roles');
    visit('#configure');
    visit('#roles');
    visit('#roles', 'pageshow');
    assert.deepEqual(restored, []);
});

test('Back and Forward restore each changed query once, including a local reset', () => {
    const { restored, replace, visit } = fixture();
    visit('#roles');
    replace('?example=correction');
    visit('#configure');
    assert.deepEqual(restored, []);
    visit('?example=ranking');
    visit('?example=correction', 'pageshow');
    visit('?example=correction');
    replace('/memory.html');
    visit('?example=ranking');
    visit('/memory.html');
    assert.deepEqual(restored, ['?example=ranking', '?example=correction', '?example=ranking', '']);
});
