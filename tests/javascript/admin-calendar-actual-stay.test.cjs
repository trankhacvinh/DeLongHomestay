const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

// Owner feedback 2026-12-04 (Miami): a Ca 1 (12:00–15:00) stay from 11:00 to 14:00 showed only the
// guest name, and its tooltip said 12:00–14:00. Bars must show the real stay time.
const source = readFileSync('src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js', 'utf8');
const partsBlock = source.slice(source.indexOf('    function localParts('), source.indexOf('    function localInput('));
const stayBlock = source.slice(source.indexOf('    function actualStart('), source.indexOf('    function bookingLabel('));
const helpers = new Function('timeZone', `${partsBlock}\n${stayBlock}\nreturn { actualStart, actualEnd, stayTimeText };`)('Asia/Ho_Chi_Minh');

// Local 01/12/2026, UTC+7. Ca 1 = 12:00–15:00 = 05:00–08:00Z.
const miami = { bookingId: 'b1', startUtc: '2026-12-01T05:00:00Z', endUtc: '2026-12-01T07:00:00Z', bookingStartUtc: '2026-12-01T04:00:00Z', bookingEndUtc: '2026-12-01T07:00:00Z' };

test('TC02: the bar of a Ca 1 stay from 11:00 to 14:00 says 11:00–14:00, not the clipped 12:00–14:00', () => {
    assert.equal(helpers.stayTimeText(miami), '11:00–14:00');
});

test('TC01/TC03/TC04: full shift, late end and both edges outside the shift use the real times', () => {
    assert.equal(helpers.stayTimeText({ startUtc: '2026-12-01T05:00:00Z', endUtc: '2026-12-01T08:00:00Z' }), '12:00–15:00');
    assert.equal(helpers.stayTimeText({ startUtc: '2026-12-01T06:00:00Z', endUtc: '2026-12-01T08:00:00Z', bookingStartUtc: '2026-12-01T06:00:00Z', bookingEndUtc: '2026-12-01T09:00:00Z' }), '13:00–16:00');
    assert.equal(helpers.stayTimeText({ startUtc: '2026-12-01T05:00:00Z', endUtc: '2026-12-01T08:00:00Z', bookingStartUtc: '2026-12-01T04:00:00Z', bookingEndUtc: '2026-12-01T09:00:00Z' }), '11:00–16:00');
});

test('TC06: a stay over midnight names both dates; one ending at midnight reads 24:00', () => {
    assert.equal(helpers.stayTimeText({ bookingStartUtc: '2026-12-01T15:00:00Z', bookingEndUtc: '2026-12-02T03:30:00Z' }), '22:00 01/12 → 10:30 02/12');
    assert.equal(helpers.stayTimeText({ bookingStartUtc: '2026-12-01T13:00:00Z', bookingEndUtc: '2026-12-01T17:00:00Z' }), '20:00–24:00');
});

test('older payloads without real times fall back to the drawn range', () => {
    assert.equal(helpers.actualStart({ startUtc: 'a' }), 'a');
    assert.equal(helpers.actualEnd({ endUtc: 'b' }), 'b');
});

test('bars, tooltips, carry-over and outside-shift stays use the real stay time', () => {
    const renderSlot = source.slice(source.indexOf('    function renderSlot('), source.indexOf('    // An overnight stay'));
    assert.match(renderSlot, /appendChild\(bookingLabel\(range, guestText\)\)/);
    assert.match(renderSlot, /\$\{stayTimeText\(range\)\} · bấm để xem booking/);
    assert.match(renderSlot, /\$\{stayTimeText\(range\)\} · bấm để xem lịch sử/);
    assert.match(renderSlot, /classList\.add\('starts-earlier'\)/);
    assert.match(renderSlot, /classList\.add\('ends-later'\)/);
    assert.match(source, /\(day\.outsideSlots \|\| \[\]\)\.filter\(range => !carried\.some/);
    assert.match(source, /localDateKey\(actualEnd\(range\)\) !== day\.date/);
    const css = readFileSync('src/DeLong.Web/wwwroot/css/admin-calendar-v2.css', 'utf8');
    assert.match(css, /\.calendar-v2-segment\.occupied\.starts-earlier\{/);
    const overview = readFileSync('src/DeLong.Web/wwwroot/js/pages/admin-calendar-overview.js', 'utf8');
    assert.match(overview, /stayText\(range\.bookingStartUtc \|\| range\.startUtc, tz\)/);
    assert.match(overview, /stayText\(range\.bookingEndUtc \|\| range\.endUtc, tz\)/);
});
