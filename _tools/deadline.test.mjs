import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withDeadline } from '../js/deadline.js';

test('canceling work stops siblings and discards a late response even if a loader ignores the signal', async () => {
    const already = AbortSignal.abort();
    let started = false;
    await assert.rejects(withDeadline(() => { started = true; }, already), { name: 'AbortError' });
    assert.equal(started, false);

    const parent = new AbortController();
    let group;
    const late = Promise.withResolvers();
    const result = withDeadline(signal => {
        group = signal;
        return late.promise;
    }, parent.signal);
    parent.abort();
    await assert.rejects(result, { name: 'AbortError' });
    assert.equal(group.aborted, true);
    late.resolve(47);
    assert.equal(await withDeadline(() => 48), 48);
});

test('a failed loader cancels siblings and propagates the original failure, including a synchronous throw', async () => {
    for (const immediate of [true, false]) {
        let group;
        await assert.rejects(withDeadline(signal => {
            group = signal;
            if (immediate) throw new TypeError('invalid configuration');
            return Promise.reject(new TypeError('invalid response'));
        }), TypeError);
        assert.equal(group.aborted, true);
    }
});
