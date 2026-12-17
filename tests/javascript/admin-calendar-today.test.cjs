const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const source = readFileSync('src/DeLong.Web/wwwroot/js/pages/admin-calendar-today.js', 'utf8');
const window = {};
vm.runInNewContext(source, { window, Intl, Date, Math, Number, String, JSON, localStorage: { getItem: () => null, setItem() { } } });
const { buildDay, bookingVisual, dayStats } = window.DeLongCalendarToday;

const date = '2026-12-09';
// Local (UTC+7) slot times: Ca 1 11:00–14:00, Ca 3 18:00–21:00, overnight 21:30–10:30.
const ca1 = ['2026-12-09T04:00:00Z', '2026-12-09T07:00:00Z'];
const ca3 = ['2026-12-09T11:00:00Z', '2026-12-09T14:00:00Z'];
const night = ['2026-12-09T14:30:00Z', '2026-12-10T03:30:00Z'];
function slot([startUtc, endUtc], rateId, occupied, free, extra) {
    return Object.assign({ rateId, rateName: rateId, rateType: 0, price: 200000, startUtc, endUtc, occupied: occupied || [], free: free || [], state: (occupied || []).length ? ((free || []).length ? 'partial' : 'occupied') : 'available' }, extra);
}
function data(rooms) {
    return { properties: [{ id: 'p', name: 'CN2', timeZoneId: 'Asia/Ho_Chi_Minh', rooms: rooms.map((slots, i) => ({ roomId: `r${i}`, roomName: `Phòng ${i}`, calendar: [{ date, slots }] })) }] };
}
const early = Date.parse('2026-12-09T00:00:00Z');

test('Rooms become rows and slot times become shared columns in time order, even with different rate ids', () => {
    const model = buildDay(data([
        [slot(night, 'a3', [], [{ startUtc: night[0], endUtc: night[1] }]), slot(ca1, 'a1', [], [{ startUtc: ca1[0], endUtc: ca1[1] }])],
        [slot(ca1, 'b1', [], [{ startUtc: ca1[0], endUtc: ca1[1] }]), slot(ca3, 'b2', [], [{ startUtc: ca3[0], endUtc: ca3[1] }])]
    ]), date, early);
    assert.deepEqual([...model.columns.map(c => c.label)], ['11h–​14h', '18h–​21h', '21h30–​10h30']);
    assert.equal(model.rows.length, 2);
    assert.deepEqual([...model.rows[0].blocks.map(b => b.kind)], ['mixed', 'missing', 'mixed']);
    assert.equal(model.rows[1].blocks[2].kind, 'missing');
});

test('An overnight stay that fills two slots is one block spanning both columns', () => {
    const stay = { bookingId: 'b1', customerName: 'An', status: 2, bookingStartUtc: ca3[0], bookingEndUtc: night[1] };
    const model = buildDay(data([[
        slot(ca1, 'c1', [], [{ startUtc: ca1[0], endUtc: ca1[1] }]),
        slot(ca3, 'c3', [{ ...stay, startUtc: ca3[0], endUtc: ca3[1] }]),
        slot(night, 'cn', [{ ...stay, startUtc: night[0], endUtc: night[1] }])
    ]]), date, early);
    const blocks = model.rows[0].blocks;
    assert.equal(blocks.length, 2);
    assert.equal(blocks[1].kind, 'booking');
    assert.equal(blocks[1].span, 2);
    assert.equal(blocks[1].range.customerName, 'An');
});

test('Free time already gone is cut at now and passed slots are marked past', () => {
    const now = Date.parse('2026-12-09T05:30:00Z'); // 12:30 local, inside Ca 1
    const model = buildDay(data([[
        slot(ca1, 'c1', [{ bookingId: 'x', startUtc: ca1[0], endUtc: '2026-12-09T05:00:00Z', status: 2 }], [{ startUtc: '2026-12-09T05:00:00Z', endUtc: ca1[1] }]),
        slot(ca3, 'c3', [], [{ startUtc: ca3[0], endUtc: ca3[1] }])
    ]]), date, now);
    const [first, second] = model.rows[0].blocks;
    assert.equal(first.past, false);
    assert.deepEqual([...first.pieces.map(p => p.type)], ['booking', 'free']);
    assert.equal(first.pieces[1].from, now);
    assert.equal(first.pieces[1].whole, false);
    assert.equal(second.pieces[0].whole, true);
    const later = buildDay(data([[slot(ca1, 'c1', [], [{ startUtc: ca1[0], endUtc: ca1[1] }])]]), date, Date.parse('2026-12-09T08:00:00Z'));
    assert.equal(later.rows[0].blocks[0].past, true);
    assert.equal(later.rows[0].blocks[0].pieces.length, 0);
});

test('Bars use the calendar colour settings with the same priority as the other views', () => {
    const colors = { confirmedColor: '#111111', unpaidColor: '#222222', checkedInColor: '#333333' };
    assert.equal(bookingVisual({ status: 2 }, colors).color, '#111111');
    assert.equal(bookingVisual({ status: 3 }, colors).color, '#333333');
    assert.equal(bookingVisual({ status: 3, balanceAmount: 100000 }, colors).color, '#222222');
    assert.equal(bookingVisual({ status: 0 }, {}).key, 'requested');
    assert.equal(bookingVisual({ status: 2, isMixedSlot: true }, {}).key, 'mixed');
    assert.equal(bookingVisual({ isRoomBlock: true, status: 2 }, colors).key, 'locked');
    assert.equal(bookingVisual({ status: 2, displayColor: '#abcdef' }, colors).color, '#abcdef');
});

test('Flexible and multi-slot bookings keep their colour even with a saved manual colour', () => {
    const colors = { flexibleTimeColor: '#FAFE01', mixedSlotColor: '#945600', confirmedColor: '#FFAF5F' };
    assert.equal(bookingVisual({ status: 2, isFlexibleTime: true, displayColor: '#FFAF5F' }, colors).color, '#FAFE01');
    assert.equal(bookingVisual({ status: 2, isMixedSlot: true, displayColor: '#FFAF5F' }, colors).color, '#945600');
});

test('Day summary counts rooms with a guest now and slots still wholly free', () => {
    const now = Date.parse('2026-12-09T12:00:00Z'); // 19:00 local
    const stats = dayStats(data([
        [slot(ca3, 'a', [{ bookingId: 'g', status: 3, startUtc: ca3[0], endUtc: ca3[1], bookingStartUtc: ca3[0], bookingEndUtc: ca3[1] }]), slot(night, 'n', [], [{ startUtc: night[0], endUtc: night[1] }])],
        [slot(ca1, 'b', [], [{ startUtc: ca1[0], endUtc: ca1[1] }]), slot(night, 'n2', [], [{ startUtc: night[0], endUtc: night[1] }])]
    ]), date, now);
    assert.equal(stats.guestsNow, 1);
    assert.equal(stats.freeSlots, 2);
    assert.equal(stats.fill, 0.25);
});
