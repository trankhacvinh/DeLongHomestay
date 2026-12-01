const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const context = { Date, Math, Number, self: undefined };
context.self = context;
vm.runInNewContext(readFileSync('src/DeLong.Web/wwwroot/js/pages/public-stay-extension.js', 'utf8'), context);
const api = context.DeLongStayExtension;
const plain = value => JSON.parse(JSON.stringify(value));
const options = (...args) => plain(api.options(...args));
const fee = api.fee;

// 15:30–18:30 local (UTC+7) = 08:30Z–11:30Z. Previous guest leaves 14:00, cleaning until 14:30.
const slot = { startUtc: '2026-12-15T08:30:00Z', endUtc: '2026-12-15T11:30:00Z', bookableStartUtc: '2026-12-15T08:30:00Z', bookableEndUtc: '2026-12-15T11:30:00Z' };

test('early check-in gives on-slot, early on-time and early-out choices', () => {
    const list = options({ ...slot, earlyCheckInUtc: '2026-12-15T07:30:00Z' }, { ...slot, earlyCheckInUtc: '2026-12-15T07:30:00Z' }, 50000);
    assert.deepEqual(list.map(x => x.id), ['slot', 'early', 'earlyOut']);
    assert.equal(list[0].outs[0].fee, 0);
    const early = list[1].outs[0];
    assert.equal(early.checkInUtc, '2026-12-15T07:30:00Z');
    assert.equal(early.checkOutUtc, '2026-12-15T11:30:00Z');
    assert.equal(early.fee, 100000);
    assert.equal(early.duration, '4 tiếng');
    // 14:30 in: out 17:30 (same length, no fee) or 18:00 (+30 min).
    assert.deepEqual(list[2].outs.map(x => [x.checkOutUtc, x.fee]), [['2026-12-15T10:30:00Z', 0], ['2026-12-15T11:00:00Z', 50000]]);
});

test('late checkout offers 30-minute steps up to the latest time', () => {
    const late = { ...slot, lateCheckOutUtc: '2026-12-15T12:45:00Z' };
    const list = options(late, late, 50000);
    assert.deepEqual(list.map(x => x.id), ['slot', 'late']);
    assert.deepEqual(list[1].outs.map(x => [x.checkOutUtc, x.fee]),
        [['2026-12-15T12:00:00Z', 50000], ['2026-12-15T12:30:00Z', 100000], ['2026-12-15T12:45:00Z', 150000]]);
});

test('no choices when nothing is possible, the room is off or the slot is already shortened', () => {
    assert.equal(options(slot, slot, 50000).length, 0);
    assert.equal(options({ ...slot, earlyCheckInUtc: '2026-12-15T07:30:00Z' }, slot, null).length, 0);
    const shortened = { ...slot, bookableStartUtc: '2026-12-15T09:00:00Z', earlyCheckInUtc: '2026-12-15T07:30:00Z' };
    assert.equal(options(shortened, shortened, 50000).length, 0);
});

test('fee counts every started 30 minutes beyond the slot length', () => {
    const nominal = 3 * 60 * 60 * 1000;
    assert.equal(fee('2026-12-15T07:30:00Z', '2026-12-15T10:30:00Z', nominal, 50000), 0);
    assert.equal(fee('2026-12-15T07:45:00Z', '2026-12-15T11:30:00Z', nominal, 50000), 100000);
    assert.equal(fee('2026-12-15T08:15:00Z', '2026-12-15T11:30:00Z', nominal, 50000), 50000);
});
