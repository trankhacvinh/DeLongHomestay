// "Hôm nay": one day, every room of the branch, for phones.
// Rooms are rows and time slots (ca) are columns, so a whole branch fits on one screen without sideways
// scrolling. A strip of dates on top changes the day. A booking that runs through several slots (18:00 → 10:30)
// is one bar with the guest's name. Bars use the same colours as the rest of the calendar (the branch's calendar
// colour settings), and an unpaid balance also shows the amount. Pinch with two fingers (or Ctrl + wheel) to zoom the grid inside its frame only.
// A tap on a guest opens a quick card (call, Zalo, open details); a tap on a free part starts a booking.
// Separate from the "Tổng quan" and "Phòng trống" code on purpose; it only reads the same overview API.
(function (global) {
    const STORAGE_KEY = 'delong.calendar.today';
    const STRIP_DAYS = 14;
    const MIN_SCALE = 0.6;
    const MAX_SCALE = 2;
    // Below this scale a cell is too small for the second line (times, prices).
    const COMPACT_SCALE = 0.85;
    const WEEKDAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    const WEEKDAYS_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const STATUS_LABELS = { 0: 'Yêu cầu mới', 1: 'Giữ phòng', 2: 'Đã xác nhận', 3: 'Đang ở', 4: 'Đã trả phòng' };

    function parseKey(key) {
        const [y, m, d] = String(key || '').split('-').map(Number);
        return new Date(Date.UTC(y, m - 1, d));
    }
    function toKey(date) {
        return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    }
    function addDays(key, amount) {
        const date = parseKey(key);
        date.setUTCDate(date.getUTCDate() + amount);
        return toKey(date);
    }
    function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
    function ms(value) { return new Date(value).getTime(); }

    const timeFormatters = new Map();
    function timeText(utcValue, timeZone) {
        let formatter = timeFormatters.get(timeZone);
        if (!formatter) {
            formatter = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
            timeFormatters.set(timeZone, formatter);
        }
        return formatter.format(new Date(utcValue));
    }
    // "19:00" -> "19h", "10:30" -> "10h30": short enough for a column header.
    function hourText(utcValue, timeZone) {
        const [h, m] = timeText(utcValue, timeZone).split(':');
        return m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`;
    }
    const dateFormatters = new Map();
    function dateKeyIn(utcValue, timeZone) {
        let formatter = dateFormatters.get(timeZone);
        if (!formatter) {
            formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
            dateFormatters.set(timeZone, formatter);
        }
        return formatter.format(new Date(utcValue));
    }
    function minutesOfDay(utcValue, timeZone) {
        const [h, m] = timeText(utcValue, timeZone).split(':').map(Number);
        return h * 60 + m;
    }
    function shortDate(key) {
        const date = parseKey(key);
        return `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    function priceText(value) {
        const amount = Number(value || 0);
        if (!amount) return '';
        if (amount >= 1000 && amount % 1000 === 0) return `${amount / 1000}k`;
        return new Intl.NumberFormat('vi-VN').format(amount);
    }
    function moneyText(value) {
        return `${new Intl.NumberFormat('vi-VN').format(Number(value || 0))}đ`;
    }
    function visibleSlots(slots) {
        return (slots || []).filter(slot => Number(slot.rateType) !== 2);
    }
    function readPrefs() {
        try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; } catch { return {}; }
    }
    function writePrefs(prefs) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { }
    }

    // Same colours and priority as the other calendar views (admin-calendar-overview.js bookingVisual),
    // taken from the branch's calendar colour settings. Kept as a copy so this view stays separate.
    function bookingVisual(range, colors) {
        colors = colors || {};
        if (range?.isRoomBlock) return { key: 'locked', color: '#64748B', label: 'Tạm khóa' };
        if (Number(range?.balanceAmount || 0) > 0) return { key: 'unpaid', color: colors.unpaidColor || '#C94B4B', label: 'Chưa thanh toán hết' };
        if (![5, 6].includes(Number(range?.status)) && range?.hasSpecialRequest === true)
            return { key: 'special', color: colors.specialRequestColor || '#7C5CC4', label: 'Có yêu cầu đặc biệt' };
        let visual;
        if (range?.isFlexibleTime === true) visual = { key: 'flexible', color: colors.flexibleTimeColor || '#D6A72C', label: 'Giờ linh động' };
        else if (range?.isMixedSlot === true) visual = { key: 'mixed', color: colors.mixedSlotColor || '#287D9B', label: 'Booking nhiều khung' };
        else if (Number(range?.status) === 0) visual = { key: 'requested', color: colors.requestedColor || '#64748B', label: 'Yêu cầu' };
        else if (Number(range?.status) === 1) visual = { key: 'held', color: colors.heldColor || '#D39B3C', label: 'Giữ phòng' };
        else if (Number(range?.status) === 3) visual = { key: 'checkedIn', color: colors.checkedInColor || '#176B63', label: 'Đã nhận phòng' };
        else visual = { key: 'confirmed', color: colors.confirmedColor || '#397967', label: Number(range?.status) === 4 ? 'Hoàn tất' : 'Đã xác nhận' };
        // Giờ linh động / nhiều khung always show their own colour: a manual colour (often the
        // "Đã có khách" colour picked by staff) must not hide them.
        if (visual.key === 'flexible' || visual.key === 'mixed') return visual;
        return range?.displayColor ? { ...visual, color: range.displayColor } : visual;
    }
    const LEGEND = [
        ['confirmed', 'confirmedColor', '#397967', 'Đã xác nhận'],
        ['checkedIn', 'checkedInColor', '#176B63', 'Đã nhận phòng'],
        ['unpaid', 'unpaidColor', '#C94B4B', 'Chưa thanh toán hết'],
        ['flexible', 'flexibleTimeColor', '#D6A72C', 'Giờ linh động'],
        ['special', 'specialRequestColor', '#7C5CC4', 'Có ghi chú'],
        ['mixed', 'mixedSlotColor', '#287D9B', 'Nhiều khung'],
        ['requested', 'requestedColor', '#64748B', 'Yêu cầu mới'],
        ['held', 'heldColor', '#D39B3C', 'Giữ phòng']
    ];
    // Dark or white text from the background's relative luminance (light colours like "Giờ linh động").
    function readableText(color) {
        const hex = String(color || '').trim().replace(/^#/, '');
        const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex.slice(0, 6);
        if (!/^[0-9a-f]{6}$/i.test(full)) return null;
        const channel = index => {
            const value = parseInt(full.slice(index, index + 2), 16) / 255;
            return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
        };
        const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
        return luminance > 0.18 ? 'dark' : 'light';
    }

    // One day of the overview API turned into rows (rooms) × columns (slot times shared by all rooms).
    // Columns are keyed by local start–end time, because every room has its own rate ids.
    // Each row holds blocks: a slot fully taken by one booking joins the next slot taken by the same booking.
    function buildDay(data, date, now) {
        const columnsByKey = new Map();
        const rooms = [];
        const multi = (data?.properties || []).length > 1;
        (data?.properties || []).forEach(property => {
            const tz = property.timeZoneId || 'Asia/Ho_Chi_Minh';
            (property.rooms || []).forEach(room => {
                const day = (room.calendar || []).find(entry => entry.date === date);
                const slots = visibleSlots(day?.slots);
                const byKey = new Map();
                slots.forEach(slot => {
                    const key = `${timeText(slot.startUtc, tz)}-${timeText(slot.endUtc, tz)}`;
                    if (!columnsByKey.has(key)) {
                        const start = minutesOfDay(slot.startUtc, tz);
                        columnsByKey.set(key, {
                            key,
                            // A break after the dash lets "14h30–17h30" wrap in a narrow column.
                            label: `${hourText(slot.startUtc, tz)}–\u200b${hourText(slot.endUtc, tz)}`,
                            name: slot.rateName || '',
                            sort: start,
                            startUtc: slot.startUtc,
                            endUtc: slot.endUtc
                        });
                    }
                    byKey.set(key, slot);
                });
                rooms.push({ property, room, tz, byKey, multi });
            });
        });
        // Overnight slots start late in the evening, so start time alone keeps them last.
        const columns = [...columnsByKey.values()].sort((a, b) => a.sort - b.sort);
        const rows = rooms.map(entry => {
            const slots = columns.map(column => entry.byKey.get(column.key) || null);
            const blocks = [];
            for (let index = 0; index < columns.length; index++) {
                const slot = slots[index];
                if (!slot) { blocks.push({ kind: 'missing', column: index, span: 1 }); continue; }
                const solo = soleBooking(slot);
                let span = 1;
                if (solo && solo.bookingId) {
                    while (index + span < columns.length) {
                        const next = soleBooking(slots[index + span]);
                        if (!next || next.bookingId !== solo.bookingId) break;
                        span++;
                    }
                }
                const past = ms(slots[index + span - 1].endUtc) <= now;
                if (solo) {
                    blocks.push({ kind: 'booking', column: index, span, slot, range: solo, past, pieces: [{ type: 'booking', range: solo, slot }] });
                } else {
                    blocks.push({ kind: 'mixed', column: index, span: 1, slot, past, pieces: slotPieces(slot, now) });
                }
                index += span - 1;
            }
            return { ...entry, slots, blocks };
        });
        return { columns, rows };
    }

    // The booking that takes the whole slot, if exactly one does.
    function soleBooking(slot) {
        if (!slot || (slot.free || []).length) return null;
        const occupied = slot.occupied || [];
        return occupied.length === 1 ? occupied[0] : null;
    }

    // What a partly booked or free slot shows, in time order: bookings and free parts. Free time already
    // gone is cut at now; a free part that has fully passed is left out.
    function slotPieces(slot, now) {
        const pieces = (slot.occupied || []).map((range, index) => ({ type: 'booking', range, index, slot, at: ms(range.startUtc) }));
        (slot.free || []).forEach(range => {
            const end = ms(range.endUtc);
            if (end <= now) return;
            const start = Math.max(ms(range.startUtc), now);
            if (end - start < 15 * 60000) return;
            pieces.push({ type: 'free', range, slot, at: start, from: start, whole: ms(range.startUtc) === ms(slot.startUtc) && end === ms(slot.endUtc) && start === ms(range.startUtc) });
        });
        return pieces.sort((a, b) => a.at - b.at);
    }

    function dayStats(data, date, now) {
        let slotsTotal = 0;
        let slotsTaken = 0;
        let freeSlots = 0;
        let guestsNow = 0;
        (data?.properties || []).forEach(property => (property.rooms || []).forEach(room => {
            const day = (room.calendar || []).find(entry => entry.date === date);
            const slots = visibleSlots(day?.slots);
            let here = false;
            slots.forEach(slot => {
                slotsTotal++;
                if (slot.state !== 'available') slotsTaken++;
                if (slot.state === 'available' && ms(slot.endUtc) > now) freeSlots++;
                (slot.occupied || []).forEach(range => {
                    if (!range.isRoomBlock && Number(range.status) !== 4
                        && ms(range.bookingStartUtc || range.startUtc) <= now && now < ms(range.bookingEndUtc || range.endUtc)) here = true;
                });
            });
            if (here) guestsNow++;
        }));
        return { fill: slotsTotal ? slotsTaken / slotsTotal : 0, freeSlots, guestsNow };
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function create(host, options) {
        options = options || {};
        const prefs = readPrefs();
        const today = options.today || toKey(new Date());
        const state = {
            from: today,
            date: today,
            scope: options.propertyId || '',
            scale: clamp(Number(prefs.scale) || 1, MIN_SCALE, MAX_SCALE),
            data: null,
            model: null,
            active: false,
            serial: 0,
            pollTimer: null,
            tickTimer: null,
            changeTimer: null
        };
        const now = () => (typeof options.now === 'function' ? options.now() : Date.now());

        host.classList.add('cal-td');
        host.innerHTML = [
            '<div class="cal-td-dates">',
            '  <button type="button" class="cal-td-shift" data-td-prev aria-label="7 ngày trước">‹</button>',
            '  <div class="cal-td-strip" data-td-strip role="group" aria-label="Chọn ngày"></div>',
            '  <button type="button" class="cal-td-shift" data-td-next aria-label="7 ngày sau">›</button>',
            '</div>',
            '<p class="cal-td-sum" data-td-sum aria-live="polite"></p>',
            '<div class="cal-td-status" data-td-status role="status">Đang tải lịch hôm nay…</div>',
            '<div class="cal-td-viewport" data-td-viewport tabindex="0" aria-label="Lịch một ngày của tất cả phòng. Chụm hai ngón để phóng to hoặc thu nhỏ khung lịch."><div class="cal-td-stage" data-td-stage></div></div>',
            '<div class="cal-td-legend" data-td-legend></div>',
            '<p class="cal-td-hint">Chụm hai ngón để phóng to, thu nhỏ khung lịch · chạm khách để xem nhanh · chạm ô trống để đặt phòng</p>'
        ].join('');

        const $ = selector => host.querySelector(selector);
        const strip = $('[data-td-strip]');
        const summary = $('[data-td-sum]');
        const statusBox = $('[data-td-status]');
        const viewport = $('[data-td-viewport]');
        const stage = $('[data-td-stage]');
        const legend = $('[data-td-legend]');

        function setStatus(message, kind) {
            statusBox.textContent = message || '';
            statusBox.className = `cal-td-status${message ? ' show' : ''}${kind ? ` ${kind}` : ''}`;
        }
        function savePrefs() { writePrefs({ scale: Math.round(state.scale * 100) / 100 }); }

        // ---- data ----------------------------------------------------------------------------
        async function load(reason) {
            if (!state.active) return;
            const serial = ++state.serial;
            const foreground = reason !== 'poll' && reason !== 'realtime';
            if (foreground) { host.classList.add('loading'); if (!state.data) setStatus('Đang tải lịch hôm nay…'); }
            try {
                // One day more than the strip, so a stay that ends on the last day still knows its end.
                const query = new URLSearchParams({ from: state.from, days: String(STRIP_DAYS + 1) });
                if (state.scope) query.set('propertyId', state.scope);
                let data;
                try {
                    data = await global.DeLongApi.get(`/api/admin/calendar/overview?${query}`);
                } catch (error) {
                    if (state.scope) { state.scope = ''; return load(reason); }
                    throw error;
                }
                if (serial !== state.serial) return;
                state.data = data;
                render();
                const rooms = (data?.properties || []).reduce((sum, property) => sum + (property.rooms || []).length, 0);
                if (!rooms) setStatus('Không có phòng đang hoạt động trong chi nhánh này.');
                else if (data?.truncated) setStatus('Có quá nhiều phòng để hiện cùng lúc. Hãy chọn từng chi nhánh.', 'warn');
                else setStatus('');
            } catch (error) {
                if (serial === state.serial) setStatus(error?.message || 'Không thể tải lịch hôm nay.', 'error');
            } finally {
                if (serial === state.serial) host.classList.remove('loading');
            }
        }

        // ---- render --------------------------------------------------------------------------
        function render() {
            renderLegend();
            renderStrip();
            renderSummary();
            renderGrid();
        }

        function renderLegend() {
            const colors = state.data?.properties?.[0]?.colors || {};
            const items = LEGEND.map(([key, setting, fallback, label]) => {
                const item = el('span');
                const swatch = el('i');
                swatch.style.background = colors[setting] || fallback;
                item.append(swatch, document.createTextNode(label));
                return item;
            });
            const lock = el('span');
            const lockSwatch = el('i');
            lockSwatch.style.background = '#64748B';
            lock.append(lockSwatch, document.createTextNode('Tạm khóa'));
            const free = el('span');
            free.append(el('i', 'free'), document.createTextNode('Trống, chạm để đặt'));
            legend.replaceChildren(...items, lock, free);
        }

        function renderStrip() {
            const at = now();
            const buttons = [];
            for (let index = 0; index < STRIP_DAYS; index++) {
                const key = addDays(state.from, index);
                const date = parseKey(key);
                const weekday = date.getUTCDay();
                const button = el('button', 'cal-td-day');
                button.type = 'button';
                button.dataset.date = key;
                button.setAttribute('aria-pressed', String(key === state.date));
                if (weekday === 0 || weekday === 6) button.classList.add('weekend');
                if (key === today) button.classList.add('is-today');
                button.append(el('span', '', key === today ? 'Hôm nay' : WEEKDAYS_SHORT[weekday]), el('b', '', String(date.getUTCDate()).padStart(2, '0')));
                const bar = el('u');
                const fill = state.data ? dayStats(state.data, key, at).fill : 0;
                bar.style.setProperty('--fill', `${Math.round(fill * 100)}%`);
                button.appendChild(bar);
                button.setAttribute('aria-label', `${WEEKDAYS[weekday]} ${shortDate(key)}, đã kín ${Math.round(fill * 100)}%`);
                buttons.push(button);
            }
            strip.replaceChildren(...buttons);
            $('[data-td-prev]').disabled = state.from <= today;
            const selected = strip.querySelector('[aria-pressed="true"]');
            if (selected) strip.scrollLeft = Math.max(0, selected.offsetLeft - strip.clientWidth / 2 + selected.offsetWidth / 2);
        }

        function renderSummary() {
            const date = parseKey(state.date);
            const stats = dayStats(state.data, state.date, now());
            const parts = [];
            if (state.date === today) parts.push(`${stats.guestsNow} phòng đang có khách`);
            parts.push(stats.freeSlots ? `${stats.freeSlots} ca còn trống` : 'không còn ca trống hẳn');
            summary.replaceChildren(el('b', '', `${WEEKDAYS[date.getUTCDay()]}, ${shortDate(state.date)}`), document.createTextNode(` · ${parts.join(' · ')}`));
        }

        function renderGrid() {
            const position = { left: viewport.scrollLeft, top: viewport.scrollTop };
            const at = now();
            const model = buildDay(state.data, state.date, at);
            state.model = model;
            const grid = el('div', 'cal-td-grid');
            grid.style.setProperty('--td-cols', String(Math.max(1, model.columns.length)));
            grid.setAttribute('role', 'grid');
            grid.appendChild(el('div', 'cal-td-corner', 'Phòng'));
            const nowColumn = state.date === today ? model.columns.findIndex(column => {
                // Column times belong to the selected date; compare by time of day against now.
                const start = ms(column.startUtc);
                const end = ms(column.endUtc);
                const shift = (parseKey(state.date) - parseKey(dateKeyIn(column.startUtc, model.rows[0]?.tz || 'Asia/Ho_Chi_Minh')));
                return start + shift <= at && at < end + shift;
            }) : -1;
            model.columns.forEach((column, index) => {
                const head = el('div', 'cal-td-head');
                if (index === nowColumn) head.classList.add('now');
                head.append(el('b', '', column.label));
                if (column.name) head.appendChild(el('small', '', column.name));
                grid.appendChild(head);
            });
            model.rows.forEach((row, rowIndex) => {
                const name = el('div', 'cal-td-room');
                name.appendChild(el('b', '', row.room.roomName || ''));
                if (row.multi) name.appendChild(el('small', '', row.property.name || ''));
                if (row.room.isBookingLocked) name.appendChild(el('small', 'lock', 'Đang khóa'));
                grid.appendChild(name);
                row.blocks.forEach((block, blockIndex) => {
                    const cell = el('div', 'cal-td-cell');
                    if (block.span > 1) cell.style.gridColumn = `span ${block.span}`;
                    if (block.past) cell.classList.add('past');
                    if (block.kind === 'missing') { cell.classList.add('missing'); grid.appendChild(cell); return; }
                    const pieces = block.pieces;
                    if (!pieces.length) cell.classList.add('empty');
                    if (pieces.length > 1) cell.classList.add('split');
                    pieces.forEach((piece, pieceIndex) => {
                        cell.appendChild(piece.type === 'booking'
                            ? bookingButton(row, block, piece, rowIndex, blockIndex, pieceIndex)
                            : freeButton(row, block, piece, rowIndex, blockIndex, pieceIndex));
                    });
                    grid.appendChild(cell);
                });
            });
            const line = el('div', 'cal-td-now');
            line.hidden = true;
            grid.appendChild(line);
            stage.replaceChildren(grid);
            applyScale();
            viewport.scrollLeft = position.left;
            viewport.scrollTop = position.top;
            placeNowLine();
        }

        function bookingButton(row, block, piece, rowIndex, blockIndex, pieceIndex) {
            const range = piece.range;
            const visual = bookingVisual(range, row.property.colors);
            const button = el('button', `cal-td-bk booking-${visual.key}`);
            if (block.past) button.classList.add('is-past');
            button.style.backgroundColor = visual.color;
            if (readableText(visual.color) === 'dark') button.classList.add('on-light');
            button.type = 'button';
            Object.assign(button.dataset, { r: rowIndex, b: blockIndex, p: pieceIndex });
            const tz = row.tz;
            const start = range.bookingStartUtc || range.startUtc;
            const end = range.bookingEndUtc || range.endUtc;
            if (visual.key === 'checkedIn' || visual.key === 'requested') button.appendChild(el('span', 'cal-td-state', visual.key === 'checkedIn' ? 'Đang ở' : 'Yêu cầu'));
            const name = range.isRoomBlock ? (range.blockReason || 'Tạm khóa') : (range.customerName || 'Khách');
            button.appendChild(el('span', 'cal-td-name', name));
            // The time line only when it says more than the column header does.
            const slotStart = ms(block.slot.startUtc);
            const slotEnd = ms(block.span > 1 ? row.slots[block.column + block.span - 1].endUtc : block.slot.endUtc);
            let when = '';
            if (Number(range.status) === 4) when = 'Đã trả';
            else if (block.past) when = '';
            else if (ms(start) !== slotStart || ms(end) !== slotEnd || block.span > 1) {
                const endDay = dateKeyIn(end, tz);
                when = `${timeText(start, tz)} → ${timeText(end, tz)}${endDay !== state.date ? (endDay === addDays(state.date, 1) ? ' mai' : ` ${shortDate(endDay)}`) : ''}`;
            }
            if (when) button.appendChild(el('span', 'cal-td-when', when));
            const balance = Number(range.balanceAmount || 0);
            if (!range.isRoomBlock && balance > 0) button.appendChild(el('span', 'cal-td-debt', `nợ ${priceText(balance)}`));
            button.setAttribute('aria-label', `${row.room.roomName}: ${name}, ${timeText(start, tz)} đến ${timeText(end, tz)}${balance > 0 ? `, còn nợ ${moneyText(balance)}` : ''}`);
            return button;
        }

        function freeButton(row, block, piece, rowIndex, blockIndex, pieceIndex) {
            const button = el('button', 'cal-td-free');
            button.type = 'button';
            Object.assign(button.dataset, { r: rowIndex, b: blockIndex, p: pieceIndex });
            const tz = row.tz;
            const from = timeText(piece.from, tz);
            const to = timeText(piece.range.endUtc, tz);
            if (piece.whole) {
                button.appendChild(el('span', 'cal-td-name', 'Trống'));
                const price = priceText(piece.slot.price);
                if (price) button.appendChild(el('span', 'cal-td-when', price));
            } else {
                button.appendChild(el('span', 'cal-td-name', `Trống từ ${from}`));
                button.appendChild(el('span', 'cal-td-when', `đến ${to}`));
            }
            button.setAttribute('aria-label', `${row.room.roomName}: trống ${from} đến ${to}. Chạm để đặt phòng`);
            return button;
        }

        // A red line at the current time across the column it falls in.
        function placeNowLine() {
            const line = stage.querySelector('.cal-td-now');
            const head = stage.querySelector('.cal-td-head.now');
            if (!line) return;
            if (!head || state.date !== today) { line.hidden = true; return; }
            const index = [...stage.querySelectorAll('.cal-td-head')].indexOf(head);
            const column = state.model?.columns[index];
            if (!column) { line.hidden = true; return; }
            const tz = state.model.rows[0]?.tz || 'Asia/Ho_Chi_Minh';
            const shift = parseKey(state.date) - parseKey(dateKeyIn(column.startUtc, tz));
            const start = ms(column.startUtc) + shift;
            const ratio = clamp((now() - start) / Math.max(1, ms(column.endUtc) - ms(column.startUtc)), 0, 1);
            line.style.left = `${head.offsetLeft + ratio * head.offsetWidth}px`;
            line.style.top = `${head.offsetTop + head.offsetHeight}px`;
            line.hidden = false;
        }

        // ---- zoom (inside the frame only) ----------------------------------------------------
        function applyScale() {
            viewport.style.setProperty('--td-s', String(state.scale));
            viewport.classList.toggle('is-compact', state.scale < COMPACT_SCALE);
            placeNowLine();
        }
        function zoomTo(nextScale, focusX, focusY, persist) {
            nextScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
            const fx = focusX ?? viewport.clientWidth / 2;
            const fy = focusY ?? viewport.clientHeight / 2;
            const grid = stage.firstElementChild;
            const before = { w: Math.max(1, grid?.offsetWidth || 1), h: Math.max(1, grid?.offsetHeight || 1) };
            const x = viewport.scrollLeft + fx;
            const y = viewport.scrollTop + fy;
            state.scale = nextScale;
            applyScale();
            const after = { w: Math.max(1, grid?.offsetWidth || 1), h: Math.max(1, grid?.offsetHeight || 1) };
            viewport.scrollLeft = x * (after.w / before.w) - fx;
            viewport.scrollTop = y * (after.h / before.h) - fy;
            if (persist !== false) savePrefs();
        }

        let pinch = null;
        let lastZoomAt = 0;
        function touchPoint(touch) {
            const rect = viewport.getBoundingClientRect();
            return { x: touch.clientX - rect.left, y: touch.clientY - rect.top };
        }
        function pinchInfo(touches) {
            const a = touchPoint(touches[0]);
            const b = touchPoint(touches[1]);
            return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        }
        function pinchFrame() {
            if (!pinch) return;
            pinch.frame = 0;
            const info = pinch.latest;
            const target = pinch.startScale * (info.distance / Math.max(1, pinch.startDistance));
            if (Math.abs(target - state.scale) > 0.004) zoomTo(target, info.x, info.y, false);
            viewport.scrollLeft -= info.x - pinch.lastX;
            viewport.scrollTop -= info.y - pinch.lastY;
            pinch.lastX = info.x;
            pinch.lastY = info.y;
        }
        viewport.addEventListener('touchstart', event => {
            if (event.touches.length !== 2) return;
            const info = pinchInfo(event.touches);
            pinch = { startScale: state.scale, startDistance: info.distance, lastX: info.x, lastY: info.y, latest: info, frame: 0 };
        }, { passive: true });
        viewport.addEventListener('touchmove', event => {
            if (!pinch || event.touches.length !== 2) return;
            // Keep the browser from zooming the whole page: only the grid changes size.
            event.preventDefault();
            pinch.latest = pinchInfo(event.touches);
            if (!pinch.frame) pinch.frame = requestAnimationFrame(pinchFrame);
        }, { passive: false });
        function endPinch() {
            if (!pinch) return;
            if (pinch.frame) cancelAnimationFrame(pinch.frame);
            pinch = null;
            lastZoomAt = Date.now();
            savePrefs();
        }
        viewport.addEventListener('touchend', event => { if (event.touches.length < 2) endPinch(); });
        viewport.addEventListener('touchcancel', endPinch);
        ['gesturestart', 'gesturechange'].forEach(type => viewport.addEventListener(type, event => event.preventDefault()));
        viewport.addEventListener('wheel', event => {
            if (!event.ctrlKey && !event.metaKey) return;
            event.preventDefault();
            const rect = viewport.getBoundingClientRect();
            zoomTo(state.scale * Math.exp(-event.deltaY * 0.0025), event.clientX - rect.left, event.clientY - rect.top);
        }, { passive: false });

        // ---- quick card ------------------------------------------------------------------------
        const sheet = el('div', 'cal-td-sheet-backdrop');
        sheet.hidden = true;
        sheet.innerHTML = '<section class="cal-td-sheet" role="dialog" aria-modal="true" aria-labelledby="cal-td-sheet-title"><div class="cal-td-grab" aria-hidden="true"></div><button type="button" class="cal-td-close" data-td-close aria-label="Đóng">×</button><div data-td-sheet-body></div></section>';
        document.body.appendChild(sheet);
        let sheetReturn = null;
        function closeSheet() {
            if (sheet.hidden) return;
            sheet.hidden = true;
            document.documentElement.classList.remove('cal-td-sheet-open');
            sheetReturn?.focus?.();
        }
        sheet.addEventListener('click', event => {
            if (event.target === sheet || event.target.closest('[data-td-close]')) closeSheet();
        });
        document.addEventListener('keydown', event => { if (event.key === 'Escape') closeSheet(); });

        function phoneDigits(value) { return String(value || '').replace(/[^\d+]/g, ''); }
        function stayText(utcValue, tz) {
            const key = dateKeyIn(utcValue, tz);
            const time = timeText(utcValue, tz);
            if (key === today) return `${time} hôm nay`;
            if (key === addDays(today, 1)) return `${time} ngày mai`;
            const date = parseKey(key);
            return `${time} ${WEEKDAYS[date.getUTCDay()]}, ${shortDate(key)}`;
        }
        function openSheet(row, range, context, trigger) {
            const tz = row.tz;
            const body = sheet.querySelector('[data-td-sheet-body]');
            const balance = Number(range.balanceAmount || 0);
            const title = el('h3', '', range.customerName || 'Khách');
            title.id = 'cal-td-sheet-title';
            if (balance > 0) title.appendChild(el('span', 'cal-td-pill', `Còn nợ ${moneyText(balance)}`));
            const meta = el('p', 'cal-td-meta', `${row.room.roomName || ''} · ${STATUS_LABELS[Number(range.status)] || 'Đã đặt'}${row.multi ? ` · ${row.property.name}` : ''}`);
            const rows = el('dl', 'cal-td-rows');
            const add = (label, value) => {
                if (!value) return;
                const line = el('div');
                line.append(el('dt', '', label), el('dd', '', value));
                rows.appendChild(line);
            };
            add('Nhận phòng', stayText(range.bookingStartUtc || range.startUtc, tz));
            add('Trả phòng', stayText(range.bookingEndUtc || range.endUtc, tz));
            add('Số điện thoại', range.customerPhone || '');
            add('Ghi chú', range.note || '');
            const actions = el('div', 'cal-td-acts');
            const phone = phoneDigits(range.customerPhone);
            if (phone) {
                const call = el('a', '', 'Gọi');
                call.href = `tel:${phone}`;
                const zalo = el('a', '', 'Zalo');
                zalo.href = `https://zalo.me/${phone.replace(/^\+84/, '0')}`;
                zalo.target = '_blank';
                zalo.rel = 'noopener';
                actions.append(call, zalo);
            }
            const open = el('button', 'pri', 'Mở chi tiết');
            open.type = 'button';
            open.addEventListener('click', () => { closeSheet(); options.onOpenBooking?.({ ...context, bookingId: range.bookingId }); });
            actions.appendChild(open);
            body.replaceChildren(title, meta, rows, actions);
            sheetReturn = trigger;
            sheet.hidden = false;
            document.documentElement.classList.add('cal-td-sheet-open');
            open.focus({ preventScroll: true });
        }

        // ---- taps --------------------------------------------------------------------------------
        stage.addEventListener('click', event => {
            const button = event.target.closest('.cal-td-bk, .cal-td-free');
            if (!button || Date.now() - lastZoomAt < 350) return;
            const row = state.model?.rows[Number(button.dataset.r)];
            const block = row?.blocks[Number(button.dataset.b)];
            const piece = block?.pieces?.[Number(button.dataset.p)];
            if (!row || !piece) return;
            const context = { propertyId: row.property.id, roomId: row.room.roomId, room: row.room, slot: piece.slot, day: { date: state.date } };
            if (piece.type === 'free') { options.onOpenFree?.({ ...context, range: piece.range }); return; }
            if (piece.range.isRoomBlock) { options.onOpenBlock?.({ ...context, range: piece.range }); return; }
            openSheet(row, piece.range, context, button);
        });

        strip.addEventListener('click', event => {
            const button = event.target.closest('[data-date]');
            if (!button || button.dataset.date === state.date) return;
            state.date = button.dataset.date;
            viewport.scrollTop = 0;
            render();
        });
        function shift(days) {
            const next = addDays(state.from, days);
            state.from = next < today ? today : next;
            state.date = state.from === today && days < 0 ? today : state.from;
            load('range');
        }
        $('[data-td-prev]').addEventListener('click', () => shift(-7));
        $('[data-td-next]').addEventListener('click', () => shift(7));

        document.addEventListener('delong:operations-change', () => {
            if (!state.active) return;
            clearTimeout(state.changeTimer);
            state.changeTimer = setTimeout(() => load('realtime'), 600);
        });
        document.addEventListener('visibilitychange', () => { if (!document.hidden && state.active) load('realtime'); });
        window.addEventListener('resize', () => { if (state.active) placeNowLine(); });

        function activate() {
            if (state.active) return;
            state.active = true;
            applyScale();
            load('activate');
            clearInterval(state.pollTimer);
            state.pollTimer = setInterval(() => { if (!document.hidden) load('poll'); }, 30000);
            // Past slots fade and the red line moves as time goes by.
            clearInterval(state.tickTimer);
            state.tickTimer = setInterval(() => { if (!document.hidden && state.data) { renderSummary(); renderGrid(); } }, 60000);
        }
        function deactivate() {
            state.active = false;
            clearInterval(state.pollTimer);
            clearInterval(state.tickTimer);
            state.pollTimer = null;
            state.tickTimer = null;
            closeSheet();
        }

        return { activate, deactivate, refresh: () => load('realtime') };
    }

    global.DeLongCalendarToday = { create, buildDay, bookingVisual, dayStats };
})(window);
