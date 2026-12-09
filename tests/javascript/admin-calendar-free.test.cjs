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
    const result = freeSlots(room([slot('2026-12-02T02:00:00Z', '2026-12-02T08:00:00Z')]), 'Asia/Ho_Chi_Minh', { now });
    assert.equal(result[0].whole, false);
    assert.deepEqual([...result[0].gaps], ['12:00–15:00']);
});

// ---- Lịch: continuous free windows --------------------------------------------------------------
const { freeWindows, windowsByDay, windowLabel } = window.DeLongCalendarFree;
const TZ = 'Asia/Ho_Chi_Minh';
// Local (UTC+7) helper: day 2 → 2026-12-02, '10:00' → ISO UTC.
const at = (day, time) => { const [h, m] = time.split(':').map(Number); return new Date(Date.UTC(2026, 11, day, h - 7, m)).toISOString(); };
// Three slots a day: 10:00–14:30, 15:00–19:30, 20:00–09:30 (+1). Bookings are given as [start, end] local pairs.
function dayOf(day, bookings) {
    const slots = [[at(day, '10:00'), at(day, '14:30')], [at(day, '15:00'), at(day, '19:30')], [at(day, '20:00'), at(day + 1, '09:30')]];
    return {
        date: `2026-12-${String(day).padStart(2, '0')}`,
        slots: slots.map(([s, e], i) => ({
            rateId: `r${i}`, rateType: i === 2 ? 1 : 0, startUtc: s, endUtc: e,
            occupied: bookings.filter(b => b.s < e && s < b.e).map(b => ({ bookingId: b.id, startUtc: b.s < s ? s : b.s, endUtc: b.e > e ? e : b.e }))
        }))
    };
}
const stays = [
    { id: 'a', s: at(2, '10:00'), e: at(2, '14:00') },
    { id: 'b', s: at(2, '22:00'), e: at(3, '09:30') },
    { id: 'c', s: at(4, '15:00'), e: at(4, '16:00') }
];
const fullRoom = { calendar: [2, 3, 4, 5].map(day => dayOf(day, stays)) };

test('Free windows run from one checkout to the next check-in, across cleaning breaks and days', () => {
    const windows = freeWindows(fullRoom, { now: early });
    const labels = JSON.parse(JSON.stringify(windows)).map(win => [new Date(win.start).toISOString(), new Date(win.end).toISOString(), win.openEnd]);
    assert.deepEqual(labels, [
        [at(2, '14:00'), at(2, '22:00'), false],
        [at(3, '09:30'), at(4, '15:00'), false],
        [at(4, '16:00'), at(6, '09:30'), true]
    ].map(([s, e, o]) => [new Date(s).toISOString(), new Date(e).toISOString(), o]));
});

test('Windows under 2 hours are skipped and past time is cut off', () => {
    const short = { calendar: [dayOf(2, [{ id: 'x', s: at(2, '10:00'), e: at(2, '13:00') }, { id: 'y', s: at(2, '14:00'), e: at(3, '09:30') }])] };
    assert.equal(freeWindows(short, { now: early }).length, 0);
    const now = Date.parse(at(2, '20:10')); // 14:00–22:00 becomes 20:15–22:00: under 2 hours
    const windows = freeWindows(fullRoom, { now });
    assert.equal(new Date(windows[0].start).toISOString(), new Date(at(3, '09:30')).toISOString());
});

test('A locked room has no free windows', () => {
    assert.equal(freeWindows({ ...fullRoom, isBookingLocked: true }, { now: early }).length, 0);
});

test('Rows: an overnight window sits on its evening row; a long window shows on every day it covers', () => {
    const windows = freeWindows(fullRoom, { now: early });
    const rows = windowsByDay(fullRoom, windows, TZ, 3);
    assert.deepEqual(JSON.parse(JSON.stringify(rows.map(row => row.items.length))), [1, 1, 2]);
    assert.equal(windowLabel(rows[0].items[0].win, '2026-12-02', TZ), '14:00 → 22:00');
    assert.equal(windowLabel(rows[1].items[0].win, '2026-12-03', TZ), '09:30 → 15:00 04/12');
    assert.equal(rows[2].items[0].fromBefore, true);
    assert.equal(windowLabel(rows[2].items[0].win, '2026-12-04', TZ), '09:30 03/12 → 15:00 04/12');
    assert.equal(windowLabel(rows[2].items[1].win, '2026-12-04', TZ), '16:00 → …');
});

// ---- Khóa cả khung: slots a booking runs into are left out -------------------------------------
test('A slot locked by overlap is not offered in the list and is busy in the timeline', () => {
    const day = dayOf(2, [{ id: 'x', s: at(2, '10:00'), e: at(2, '15:10') }]);
    day.slots[1].overlapLock = { causes: [{ customerName: 'Khách A', startUtc: at(2, '10:00'), endUtc: at(2, '15:10'), isRoomBlock: false }] };
    day.slots[1].free = [{ startUtc: at(2, '15:10'), endUtc: at(2, '19:30') }];
    const windows = freeWindows({ calendar: [day] }, { now: early });
    assert.equal(windows.length, 1);
    assert.equal(windows[0].start, Date.parse(at(2, '19:30')));
    const listed = freeSlots({ calendar: [day] }, TZ, { now: early });
    assert.ok(!listed.some(item => item.time === '15:00–19:30'));
});

test('Without the lock the rest of a partly booked slot is still free', () => {
    const day = dayOf(2, [{ id: 'x', s: at(2, '10:00'), e: at(2, '15:10') }]);
    const windows = freeWindows({ calendar: [day] }, { now: early });
    assert.equal(windows[0].start, Date.parse(at(2, '15:10')));
});
