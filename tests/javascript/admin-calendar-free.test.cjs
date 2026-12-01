const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const source = readFileSync('src/DeLong.Web/wwwroot/js/pages/admin-calendar-free.js', 'utf8');
const window = {};
vm.runInNewContext(source, { window, Intl, Date, Math, Number, String, JSON, localStorage: { getItem: () => null, setItem() { } } });
const { freeSlots } = window.DeLongCalendarFree;

const slot = (start, end, extra) => Object.assign({ rateId: start, rateName: 'Ca', price: 200000, rateType: 1, startUtc: start, endUtc: end, occupied: [], free: [{ startUtc: start, endUtc: end }] }, extra);
const room = slots => ({ calendar: [{ date: '2026-12-02', slots }] });
const early = Date.parse('2026-12-01T00:00:00Z');

test('A wholly free slot is offered with its time and price', () => {
    const result = freeSlots(room([slot('2026-12-02T02:00:00Z', '2026-12-02T06:30:00Z')]), 'Asia/Ho_Chi_Minh', { now: early });
    assert.equal(result.length, 1);
    assert.equal(result[0].whole, true);
    assert.equal(result[0].time, '09:00–13:30');
});

test('A partly booked slot lists only its free gaps; short gaps and booked slots are left out', () => {
    const partial = slot('2026-12-02T07:00:00Z', '2026-12-02T10:00:00Z', {
        occupied: [{ startUtc: '2026-12-02T07:00:00Z', endUtc: '2026-12-02T08:00:00Z' }],
        free: [{ startUtc: '2026-12-02T08:00:00Z', endUtc: '2026-12-02T10:00:00Z' }]
    });
    const tiny = slot('2026-12-02T10:30:00Z', '2026-12-02T14:30:00Z', { occupied: [{}], free: [{ startUtc: '2026-12-02T14:00:00Z', endUtc: '2026-12-02T14:30:00Z' }] });
    const full = slot('2026-12-02T15:00:00Z', '2026-12-03T01:30:00Z', { occupied: [{}], free: [] });
    const result = freeSlots(room([partial, tiny, full]), 'Asia/Ho_Chi_Minh', { now: early });
    assert.equal(result.length, 1);
    assert.equal(result[0].whole, false);
    assert.deepEqual([...result[0].gaps], ['15:00–17:00']);
});

test('Time already past is not offered and now rounds up to the quarter hour', () => {
    const now = Date.parse('2026-12-02T04:57:00Z'); // 11:57 local
    const result = freeSlots(room([slot('2026-12-02T02:00:00Z', '2026-12-02T06:30:00Z')]), 'Asia/Ho_Chi_Minh', { now });
    assert.equal(result[0].whole, false);
    assert.deepEqual([...result[0].gaps], ['12:00–13:30']);
});
