// "Phòng trống": read-only free times for answering guests quickly on the phone or in chat.
// Nothing here can book, edit or lock: it only reads the same overview API as "Tổng quan"
// (rooms of the user's branches) and shows no guest data.
//
// Two ways to look at it:
//  - Lịch (default): laid out like "Tổng quan" (day rows, one column per room). Each cell shows the
//    room's free windows as timeline bars labelled "14:00 → 10:30 05/12". A window is the whole
//    stretch between two bookings, so it can run across several days. Windows under 2 hours are left out.
//  - Danh sách: one day, free time per slot with prices, and copy buttons for Zalo / Messenger.
(function (global) {
    const STORAGE_KEY = 'delong.calendar.free';
    const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    // A free window shorter than this is not worth offering to a guest.
    const MIN_FREE_MINUTES = 120;
    // Slots are often separated by a short cleaning break (15:00 → 15:30). A free room stays free
    // through such a break, so gaps up to this long between slots do not split a window.
    const SLOT_GAP_MINUTES = 90;
    // A window from an earlier day shows again on a later row only when it leaves at least this much
    // free time there, so an overnight gap that ends at 12:00 does not appear twice.
    const CONTINUE_MINUTES = 240;
    const GRID_DAYS = 14;
    const MIN_WIDTH = 110;
    const MAX_WIDTH = 260;
    const ROOM_COLORS = ['#C97B6B', '#2F5D6B', '#7A8F3C', '#8A5A9E', '#B8873A', '#3D7F8F', '#A35468', '#4F6FA8', '#6B7F5C', '#9A6B3F'];
    const MINUTE = 60000;
    // Fallback refresh when no push arrives (other branches beyond the stream cap, dropped connections).
    const POLL_MS = 20000;
    const MAX_EXTRA_STREAMS = 3;
    const QUARTER = 15 * MINUTE;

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
    function shortDate(key) {
        const date = parseKey(key);
        return `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    function dayLabel(key) {
        return `${WEEKDAYS[parseKey(key).getUTCDay()]} ${shortDate(key)}`;
    }
    function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
    function readPrefs() {
        try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; } catch { return {}; }
    }
    function writePrefs(prefs) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { }
    }
    const formatters = new Map();
    function timeText(utcValue, timeZone) {
        let formatter = formatters.get(timeZone);
        if (!formatter) {
            formatter = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
            formatters.set(timeZone, formatter);
        }
        return formatter.format(new Date(utcValue));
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
    function priceText(value) {
        const amount = Number(value || 0);
        if (!amount) return '';
        if (amount >= 1000 && amount % 1000 === 0) return `${amount / 1000}k`;
        return new Intl.NumberFormat('vi-VN').format(amount);
    }
    function minutes(range) {
        return (new Date(range.endUtc).getTime() - new Date(range.startUtc).getTime()) / MINUTE;
    }
    function durationText(totalMinutes) {
        const h = Math.floor(totalMinutes / 60);
        const m = Math.round(totalMinutes % 60);
        if (h >= 24) {
            const days = Math.floor(h / 24);
            const rest = h % 24;
            return rest ? `${days} ngày ${rest}h` : `${days} ngày`;
        }
        return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
    }
    // "Now" rounded up to the next quarter hour (11:57 → 12:00): time already past is not on offer.
    function roundedNow(now) {
        return Math.ceil((now ?? Date.now()) / QUARTER) * QUARTER;
    }
    // Today's date on this device (not UTC: at 06:00 in Vietnam UTC is still yesterday).
    function localToday() {
        const date = new Date();
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }
    function roomColor(index) { return ROOM_COLORS[index % ROOM_COLORS.length]; }

    // Merge sorted [start, end] pairs that overlap or are at most `gap` ms apart.
    function mergeRanges(ranges, gap) {
        const sorted = ranges.filter(range => range[1] > range[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const merged = [];
        sorted.forEach(range => {
            const last = merged[merged.length - 1];
            if (last && range[0] <= last[1] + gap) last[1] = Math.max(last[1], range[1]);
            else merged.push([range[0], range[1]]);
        });
        return merged;
    }

    // ---- Lịch: continuous free windows per room ------------------------------------------------
    // The API gives each slot's booked pieces (clipped to the slot). A booking is rebuilt from its
    // pieces (earliest start → latest end), so a stay that crosses a cleaning break stays whole.
    // Bookable time is the union of the room's slots (Nightly slots only when the room has nothing else).
    // Free windows = bookable time minus bookings (and slots locked by overlap), cut at "now", 2 hours or longer.
    function freeWindows(room, options) {
        options = options || {};
        const minMinutes = options.minMinutes ?? MIN_FREE_MINUTES;
        const now = roundedNow(options.now);
        const days = room?.calendar || [];
        const all = days.flatMap(day => day.slots || []);
        const regular = all.filter(slot => Number(slot.rateType) !== 2);
        const coverageSlots = regular.length ? regular : all;
        const coverage = mergeRanges(coverageSlots.map(slot => [new Date(slot.startUtc).getTime(), new Date(slot.endUtc).getTime()]), SLOT_GAP_MINUTES * MINUTE);
        if (!coverage.length) return [];
        const lastEnd = coverage[coverage.length - 1][1];
        if (room.isBookingLocked) return [];

        const stays = new Map();
        all.forEach(slot => (slot.occupied || []).forEach((range, index) => {
            const start = new Date(range.startUtc).getTime();
            const end = new Date(range.endUtc).getTime();
            if (!(end > start)) return;
            const key = range.bookingId || `${slot.rateId}|${slot.startUtc}|${index}`;
            const stay = stays.get(key);
            if (stay) { stay[0] = Math.min(stay[0], start); stay[1] = Math.max(stay[1], end); }
            else stays.set(key, [start, end]);
        }));
        // Branch setting "Khóa cả khung": a slot a booking runs into cannot be sold, so it counts as busy.
        all.forEach(slot => {
            if (slot.overlapLock) stays.set(`lock|${slot.rateId}|${slot.startUtc}`, [new Date(slot.startUtc).getTime(), new Date(slot.endUtc).getTime()]);
        });
        const busy = mergeRanges([...stays.values()], 0);

        const result = [];
        coverage.forEach(([coverStart, coverEnd]) => {
            let cursor = coverStart;
            busy.forEach(([busyStart, busyEnd]) => {
                if (busyEnd <= cursor || busyStart >= coverEnd) return;
                if (busyStart > cursor) result.push([cursor, busyStart]);
                cursor = Math.max(cursor, busyEnd);
            });
            if (cursor < coverEnd) result.push([cursor, coverEnd]);
        });
        return result
            .map(([start, end]) => [Math.max(start, now), end])
            .filter(([start, end]) => (end - start) / MINUTE >= minMinutes)
            .map(([start, end]) => ({ start, end, openEnd: end >= lastEnd }));
    }

    // Which day rows a window shows on. A window always shows on the day it starts. A room's "day" runs
    // from its first slot of that day to the first slot of the next day, so an overnight window
    // 22:00 → 09:30 sits on the evening's row only, while a window that covers a later day for
    // 2 hours or more shows again there as a continuation ("↳ 10:00 03/12 → 15:00 04/12").
    function dayBounds(room) {
        return (room?.calendar || []).map(day => {
            const starts = (day.slots || []).map(slot => new Date(slot.startUtc).getTime());
            return { date: day.date, start: starts.length ? Math.min(...starts) : null };
        });
    }
    function windowsByDay(room, windows, timeZone, rowCount) {
        const bounds = dayBounds(room);
        const rows = [];
        for (let i = 0; i < rowCount; i++) {
            const date = bounds[i]?.date;
            let start = bounds[i]?.start;
            if (start == null) { rows.push({ date, start: null, end: null, items: [] }); continue; }
            let end = bounds[i + 1]?.start;
            if (end == null || end <= start) end = start + 24 * 60 * MINUTE;
            const items = [];
            windows.forEach(win => {
                const startsHere = dateKeyIn(win.start, timeZone) === date;
                const overlap = Math.min(win.end, end) - Math.max(win.start, start);
                if (!startsHere && (win.start > start || overlap / MINUTE < CONTINUE_MINUTES)) return;
                items.push({
                    win,
                    left: clamp((Math.max(win.start, start) - start) / (end - start) * 100, 0, 100),
                    right: clamp((Math.min(win.end, end) - start) / (end - start) * 100, 0, 100),
                    fromBefore: !startsHere,
                    goesOn: win.end > end
                });
            });
            rows.push({ date, start, end, items });
        }
        return rows;
    }
    // "14:00 → 18:00" on its own day, "22:00 → 10:30 05/12" when it ends on another day,
    // "10:30 04/12 → 14:00 06/12" on a later row of a long window, "14:00 → …" when it runs past the data.
    function windowEndText(win, rowDate, timeZone) {
        if (win.openEnd) return '…';
        const endDate = dateKeyIn(win.end, timeZone);
        return timeText(win.end, timeZone) + (endDate !== rowDate ? ` ${shortDate(endDate)}` : '');
    }
    function windowStartText(win, timeZone) {
        return `${timeText(win.start, timeZone)} ${shortDate(dateKeyIn(win.start, timeZone))}`;
    }
    function windowLabel(win, rowDate, timeZone) {
        const startDate = dateKeyIn(win.start, timeZone);
        const endDate = dateKeyIn(win.end, timeZone);
        const startText = timeText(win.start, timeZone) + (startDate !== rowDate ? ` ${shortDate(startDate)}` : '');
        if (win.openEnd) return `${startText} → …`;
        const endText = timeText(win.end, timeZone) + (endDate !== rowDate || startDate !== rowDate ? ` ${shortDate(endDate)}` : '');
        return `${startText} → ${endText}`;
    }

    // ---- Danh sách: one room on one day → the slots a guest can still take ---------------------
    // whole: the slot is entirely free (offer it at its price); otherwise list the free gaps in it.
    function freeSlots(room, timeZone, options) {
        const day = (room.calendar || [])[0];
        if (!day) return [];
        const now = roundedNow(options?.now);
        const result = [];
        (day.slots || [])
            .filter(slot => Number(slot.rateType) !== 2)
            .sort((a, b) => new Date(a.startUtc) - new Date(b.startUtc))
            .forEach(slot => {
                if (slot.overlapLock) return;
                const gaps = (slot.free || [])
                    .map(range => ({ startUtc: new Date(Math.max(new Date(range.startUtc).getTime(), now)).toISOString(), endUtc: range.endUtc }))
                    .filter(range => minutes(range) >= MIN_FREE_MINUTES);
                if (!gaps.length) return;
                const whole = (slot.occupied || []).length === 0 && gaps.length === 1
                    && gaps[0].startUtc === new Date(slot.startUtc).toISOString() && new Date(gaps[0].endUtc).getTime() === new Date(slot.endUtc).getTime();
                result.push({
                    whole,
                    name: slot.rateName || '',
                    price: slot.price,
                    time: `${timeText(slot.startUtc, timeZone)}–${timeText(slot.endUtc, timeZone)}`,
                    gaps: gaps.map(range => `${timeText(range.startUtc, timeZone)}–${timeText(range.endUtc, timeZone)}`)
                });
            });
        return result;
    }

    function create(host, options) {
        options = options || {};
        const prefs = readPrefs();
        let today = options.today || localToday();
        const state = {
            view: prefs.view === 'grid' ? 'grid' : 'list',
            date: today,
            from: today,
            width: clamp(Number(prefs.width) || 150, MIN_WIDTH, MAX_WIDTH),
            // Start on the branch chosen for the page (only its rooms); other branches stay in the picker.
            // In the top bar's "Tất cả chi nhánh" mode every branch shows from the start.
            scope: document.body?.dataset.branchView === 'all' ? '' : (options.propertyId || pagePropertyId() || (typeof prefs.scope === 'string' ? prefs.scope : '')),
            onlyFree: prefs.onlyFree !== false,
            data: null,
            grid: null,
            active: false,
            serial: 0,
            pollTimer: null,
            clockTimer: null,
            changeTimer: null,
            streams: new Map(),
            loadedAt: 0
        };

        host.innerHTML = [
            '<div class="cal-free-top">',
            '  <div class="cal-free-view" role="group" aria-label="Kiểu xem phòng trống"><button type="button" data-free-view="grid">Lịch</button><button type="button" data-free-view="list">Danh sách</button></div>',
            '  <label class="cal-free-scope" data-free-scope-wrap hidden><select data-free-scope aria-label="Chi nhánh"></select></label>',
            '</div>',
            '<div class="cal-free-grid-tools" data-free-grid-tools>',
            '  <div class="cal-free-range"><button type="button" class="cal-free-arrow" data-free-prev aria-label="Tuần trước">‹</button><strong data-free-range>—</strong><button type="button" class="cal-free-arrow" data-free-next aria-label="Tuần sau">›</button><button type="button" data-free-today>Hôm nay</button></div>',
            '  <div class="cal-free-zoom" role="group" aria-label="Độ rộng cột"><button type="button" data-free-narrow aria-label="Thu hẹp cột">−</button><button type="button" data-free-wide aria-label="Mở rộng cột">+</button></div>',
            '</div>',
            '<div class="cal-free-toolbar" data-free-list-tools>',
            '  <div class="cal-free-days" data-free-days role="group" aria-label="Chọn ngày"></div>',
            '  <div class="cal-free-filters">',
            '    <label class="cal-free-only"><input type="checkbox" data-free-only> Chỉ phòng còn trống</label>',
            '    <button type="button" class="cal-free-copy-all" data-free-copy-all>Sao chép cả ngày</button>',
            '  </div>',
            '</div>',
            '<div class="cal-free-live" data-free-live aria-live="off"><i></i><span data-free-live-text>Đang kết nối…</span></div>',
            '<div class="cal-free-status" data-free-status role="status"></div>',
            '<div class="cal-free-viewport" data-free-viewport tabindex="0" aria-label="Lịch phòng trống. Mỗi thanh xanh là một khoảng phòng còn trống."></div>',
            '<div class="cal-free-list" data-free-list></div>',
            '<p class="cal-free-note" data-free-note></p>'
        ].join('');

        const $ = selector => host.querySelector(selector);
        const daysBox = $('[data-free-days]');
        const list = $('[data-free-list]');
        const viewport = $('[data-free-viewport]');
        const statusBox = $('[data-free-status]');
        const scopeWrap = $('[data-free-scope-wrap]');
        const scopeSelect = $('[data-free-scope]');
        const onlyBox = $('[data-free-only]');
        const note = $('[data-free-note]');
        onlyBox.checked = state.onlyFree;

        function savePrefs() { writePrefs({ view: state.view, width: state.width, scope: state.scope, onlyFree: state.onlyFree }); }
        function setStatus(message, kind) {
            statusBox.textContent = message || '';
            statusBox.className = `cal-free-status${message ? ' show' : ''}${kind ? ` ${kind}` : ''}`;
        }
        function el(tag, className, text) {
            const node = document.createElement(tag);
            if (className) node.className = className;
            if (text !== undefined) node.textContent = text;
            return node;
        }

        function syncView() {
            const grid = state.view === 'grid';
            host.querySelectorAll('[data-free-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.freeView === state.view)));
            $('[data-free-grid-tools]').hidden = !grid;
            $('[data-free-list-tools]').hidden = grid;
            viewport.hidden = !grid;
            list.hidden = grid;
            note.textContent = grid
                ? 'Mỗi thanh xanh là một khoảng phòng còn trống, từ giờ khách trước trả phòng đến giờ khách sau nhận phòng. Khoảng dưới 2 tiếng không hiện. Chạm vào thanh để sao chép giờ trống.'
                : 'Chỉ để xem và tư vấn: giờ trống tính theo lịch hiện tại, giá là giá khung giờ chưa gồm ưu đãi. Khoảng dưới 2 tiếng không hiện. Đặt phòng ở tab Từng phòng hoặc Tổng quan.';
            const end = addDays(state.from, GRID_DAYS - 1);
            $('[data-free-range]').textContent = `${shortDate(state.from)} → ${shortDate(end)}`;
            $('[data-free-prev]').disabled = state.from <= today;
            viewport.style.setProperty('--fr-w', `${state.width}px`);
            $('[data-free-narrow]').disabled = state.width <= MIN_WIDTH;
            $('[data-free-wide]').disabled = state.width >= MAX_WIDTH;
        }

        // Today and the next 13 days as tappable chips; the selected one scrolls into view.
        function renderDays() {
            const fragment = document.createDocumentFragment();
            for (let i = 0; i < 14; i++) {
                const key = addDays(today, i);
                const button = el('button', 'cal-free-day');
                button.type = 'button';
                button.dataset.date = key;
                button.setAttribute('aria-pressed', String(key === state.date));
                const date = parseKey(key);
                if (date.getUTCDay() === 0 || date.getUTCDay() === 6) button.classList.add('weekend');
                button.append(el('b', '', i === 0 ? 'Hôm nay' : i === 1 ? 'Ngày mai' : WEEKDAYS[date.getUTCDay()]), el('small', '', shortDate(key)));
                fragment.appendChild(button);
            }
            daysBox.replaceChildren(fragment);
            daysBox.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }

        function renderScope() {
            const accessible = state.data?.accessibleProperties || [];
            scopeWrap.hidden = accessible.length < 2;
            const fragment = document.createDocumentFragment();
            const all = el('option', '', 'Tất cả chi nhánh');
            all.value = '';
            fragment.appendChild(all);
            accessible.forEach(property => {
                const option = el('option', '', property.name);
                option.value = property.id;
                fragment.appendChild(option);
            });
            scopeSelect.replaceChildren(fragment);
            scopeSelect.value = state.scope;
        }

        async function copy(text, message) {
            try {
                await navigator.clipboard.writeText(text);
            } catch {
                // Older in-app browsers: fall back to a hidden textarea.
                const area = el('textarea');
                area.value = text;
                area.setAttribute('readonly', '');
                area.style.position = 'fixed';
                area.style.opacity = '0';
                document.body.appendChild(area);
                area.select();
                try { document.execCommand('copy'); } catch { }
                area.remove();
            }
            setStatus(message, 'ok');
            clearTimeout(copy.timer);
            copy.timer = setTimeout(() => setStatus(''), 2500);
        }

        // ---- Lịch ----------------------------------------------------------------------------
        function buildGrid() {
            const rooms = [];
            let colorIndex = 0;
            (state.data?.properties || []).forEach((property, propertyIndex) => (property.rooms || []).forEach((room, roomIndex) => {
                const windows = freeWindows(room);
                rooms.push({
                    property,
                    room,
                    color: roomColor(colorIndex++),
                    groupStart: roomIndex === 0 && propertyIndex > 0,
                    hasSlots: (room.calendar || []).some(day => (day.slots || []).length),
                    rows: windowsByDay(room, windows, property.timeZoneId, GRID_DAYS)
                });
            }));
            state.grid = rooms;
        }

        function renderGrid() {
            const position = { left: viewport.scrollLeft, top: viewport.scrollTop };
            const rooms = state.grid || [];
            const multi = (state.data?.properties || []).length > 1;
            if (!rooms.length) {
                viewport.replaceChildren(el('p', 'cal-free-none', 'Không có phòng trong phạm vi chi nhánh của tài khoản này.'));
                return;
            }
            const table = el('table', 'cal-fr-table');
            const head = el('tr');
            const corner = el('th', 'cal-fr-corner', 'Ngày');
            head.appendChild(corner);
            rooms.forEach(item => {
                const th = el('th', 'cal-fr-room');
                th.style.setProperty('--room-color', item.color);
                if (item.groupStart) th.classList.add('group-start');
                th.appendChild(el('span', 'cal-fr-room-name', item.room.roomName));
                if (multi) th.appendChild(el('small', '', item.property.name));
                if (item.room.isBookingLocked) th.appendChild(el('small', 'cal-fr-room-lock', 'Đang khóa'));
                head.appendChild(th);
            });
            const thead = el('thead');
            thead.appendChild(head);
            table.appendChild(thead);
            const tbody = el('tbody');
            for (let i = 0; i < GRID_DAYS; i++) {
                const date = addDays(state.from, i);
                const tr = el('tr');
                const weekday = parseKey(date).getUTCDay();
                if (weekday === 0 || weekday === 6) tr.classList.add('weekend');
                if (date === today) tr.classList.add('today');
                const th = el('th', 'cal-fr-day');
                th.scope = 'row';
                th.append(el('b', '', WEEKDAYS[weekday]), el('small', '', shortDate(date)));
                if (date === today) th.title = 'Hôm nay';
                tr.appendChild(th);
                rooms.forEach((item, roomIndex) => {
                    const td = el('td', 'cal-fr-cell');
                    if (item.groupStart) td.classList.add('group-start');
                    const row = item.rows[i];
                    if (item.room.isBookingLocked) {
                        td.classList.add('is-locked');
                        td.appendChild(el('span', 'cal-fr-empty', 'Đang khóa'));
                    } else if (!item.hasSlots || !row || row.start == null) {
                        td.classList.add('is-missing');
                    } else if (!row.items.length) {
                        td.classList.add('is-full');
                        td.appendChild(el('span', 'cal-fr-empty', date < today ? '' : 'Kín'));
                    } else {
                        row.items.forEach((entry, itemIndex) => {
                            const label = windowLabel(entry.win, date, item.property.timeZoneId);
                            const line = el('button', 'cal-fr-win');
                            line.type = 'button';
                            line.dataset.room = String(roomIndex);
                            line.dataset.day = String(i);
                            line.dataset.item = String(itemIndex);
                            if (entry.fromBefore) line.classList.add('from-before');
                            if (entry.goesOn) line.classList.add('goes-on');
                            const bar = el('span', 'cal-fr-bar');
                            bar.style.left = `${entry.left}%`;
                            bar.style.width = `${Math.max(3, entry.right - entry.left)}%`;
                            const text = el('span', 'cal-fr-text');
                            const duration = entry.win.openEnd ? '' : durationText((entry.win.end - entry.win.start) / MINUTE);
                            if (entry.fromBefore) {
                                // Continuation of a window from an earlier day: lead with when it ends.
                                text.append(el('b', '', `đến ${windowEndText(entry.win, date, item.property.timeZoneId)}`),
                                    el('small', '', `từ ${windowStartText(entry.win, item.property.timeZoneId)}${duration ? ` · ${duration}` : ''}`));
                            } else {
                                text.append(el('b', '', label));
                                if (duration) text.append(el('small', '', duration));
                            }
                            line.append(bar, text);
                            line.title = `${item.room.roomName}: trống ${label}`;
                            line.setAttribute('aria-label', `${item.room.roomName} trống ${label}. Chạm để sao chép.`);
                            td.appendChild(line);
                        });
                    }
                    // Today's row: a red line at the current time, so staff see at a glance what is already past.
                    if (date === today && row?.start != null && Date.now() > row.start && Date.now() < row.end) {
                        const marker = el('span', 'cal-fr-now');
                        marker.style.left = `${(Date.now() - row.start) / (row.end - row.start) * 100}%`;
                        marker.title = `Bây giờ ${timeText(Date.now(), item.property.timeZoneId)}`;
                        td.classList.add('has-now');
                        td.appendChild(marker);
                    }
                    tr.appendChild(td);
                });
                tbody.appendChild(tr);
            }
            table.appendChild(tbody);
            viewport.replaceChildren(table);
            viewport.scrollLeft = position.left;
            viewport.scrollTop = position.top;
        }

        viewport.addEventListener('click', event => {
            const line = event.target.closest('.cal-fr-win');
            if (!line) return;
            const item = state.grid?.[Number(line.dataset.room)];
            const entry = item?.rows[Number(line.dataset.day)]?.items[Number(line.dataset.item)];
            if (!entry) return;
            const date = addDays(state.from, Number(line.dataset.day));
            const tz = item.property.timeZoneId;
            const startDate = dateKeyIn(entry.win.start, tz);
            const endDate = dateKeyIn(entry.win.end, tz);
            const start = `${timeText(entry.win.start, tz)} ${dayLabel(startDate)}`;
            const end = entry.win.openEnd ? 'sau đó vẫn trống' : `${timeText(entry.win.end, tz)}${endDate !== startDate ? ` ${dayLabel(endDate)}` : ''}`;
            const branch = (state.data?.properties || []).length > 1 ? ` (${item.property.name})` : '';
            copy(`${item.room.roomName}${branch} trống từ ${start} đến ${end}`, `Đã sao chép: ${item.room.roomName} trống ${windowLabel(entry.win, date, tz)}.`);
        });

        // ---- Danh sách -----------------------------------------------------------------------
        function listRooms() {
            const result = [];
            (state.data?.properties || []).forEach(property => (property.rooms || []).forEach(room => {
                const slots = room.isBookingLocked ? [] : freeSlots(room, property.timeZoneId);
                result.push({ property, room, slots });
            }));
            return result;
        }

        function roomText(entry, withBranch) {
            const name = withBranch ? `${entry.room.roomName} (${entry.property.name})` : entry.room.roomName;
            if (!entry.slots.length) return `• ${name}: hết phòng`;
            const parts = entry.slots.map(slot => {
                if (slot.whole) {
                    const price = priceText(slot.price);
                    return `${slot.time}${price ? ` (${price})` : ''}`;
                }
                return `trống ${slot.gaps.join(', ')}`;
            });
            return `• ${name}: ${parts.join(', ')}`;
        }

        function renderList() {
            const entries = listRooms();
            const multi = (state.data?.properties || []).length > 1;
            const shown = state.onlyFree ? entries.filter(entry => entry.slots.length) : entries;
            const freeCount = entries.filter(entry => entry.slots.length).length;
            const fragment = document.createDocumentFragment();
            const summary = el('p', 'cal-free-summary');
            summary.append(el('b', '', dayLabel(state.date)), ` · ${freeCount}/${entries.length} phòng còn giờ trống`);
            fragment.appendChild(summary);
            let groupId = '';
            shown.forEach((entry, index) => {
                if (multi && entry.property.id !== groupId) {
                    groupId = entry.property.id;
                    fragment.appendChild(el('h3', 'cal-free-branch', entry.property.name));
                }
                const card = el('article', `cal-free-room${entry.slots.length ? '' : ' is-full'}`);
                const head = el('header');
                head.appendChild(el('strong', '', entry.room.roomName));
                const copyButton = el('button', 'cal-free-copy', 'Sao chép');
                copyButton.type = 'button';
                copyButton.dataset.copy = String(index);
                copyButton.setAttribute('aria-label', `Sao chép giờ trống ${entry.room.roomName}`);
                if (entry.slots.length) head.appendChild(copyButton);
                card.appendChild(head);
                const body = el('div', 'cal-free-slots');
                if (entry.room.isBookingLocked) body.appendChild(el('span', 'cal-free-empty', 'Tạm ngừng nhận đặt'));
                else if (!entry.slots.length) body.appendChild(el('span', 'cal-free-empty', 'Hết giờ trống'));
                entry.slots.forEach(slot => {
                    const chip = el('span', `cal-free-slot${slot.whole ? ' is-whole' : ' is-partial'}`);
                    if (slot.whole) {
                        chip.appendChild(el('b', '', slot.time));
                        const price = priceText(slot.price);
                        if (price) chip.appendChild(el('small', '', price));
                    } else {
                        chip.appendChild(el('b', '', `Trống ${slot.gaps.join(', ')}`));
                        chip.appendChild(el('small', '', `trong ${slot.time}`));
                    }
                    if (slot.name) chip.title = slot.name;
                    body.appendChild(chip);
                });
                card.appendChild(body);
                fragment.appendChild(card);
            });
            if (!shown.length) fragment.appendChild(el('p', 'cal-free-none', entries.length ? 'Ngày này không còn phòng trống.' : 'Không có phòng trong phạm vi chi nhánh của tài khoản này.'));
            list.replaceChildren(fragment);
            list._entries = shown;
        }

        list.addEventListener('click', event => {
            const button = event.target.closest('[data-copy]');
            const entry = button ? list._entries?.[Number(button.dataset.copy)] : null;
            if (!entry) return;
            copy(`Phòng trống ${dayLabel(state.date)}:\n${roomText(entry, false)}`, `Đã sao chép giờ trống ${entry.room.roomName}.`);
        });
        $('[data-free-copy-all]').addEventListener('click', () => {
            if (state.view !== 'list') return;
            const entries = listRooms().filter(entry => entry.slots.length);
            if (!entries.length) { setStatus('Ngày này không còn phòng trống để sao chép.', 'warn'); return; }
            const multi = (state.data?.properties || []).length > 1;
            copy(`Phòng trống ${dayLabel(state.date)}:\n${entries.map(entry => roomText(entry, multi)).join('\n')}`, `Đã sao chép ${entries.length} phòng còn trống.`);
        });

        // ---- data ----------------------------------------------------------------------------
        async function load(reason) {
            if (!state.active) return;
            const serial = ++state.serial;
            const foreground = reason !== 'poll' && reason !== 'realtime';
            const view = state.view;
            if (foreground) { host.classList.add('loading'); setStatus('Đang tải phòng trống…'); }
            try {
                // The grid asks for one day more than it shows, so a window on the last row knows when it ends.
                const query = view === 'grid'
                    ? new URLSearchParams({ from: state.from, days: String(GRID_DAYS + 1) })
                    : new URLSearchParams({ from: state.date, days: '1' });
                if (state.scope) query.set('propertyId', state.scope);
                let data;
                try {
                    data = await global.DeLongApi.get(`/api/admin/calendar/overview?${query}`);
                } catch (error) {
                    if (state.scope) { state.scope = ''; savePrefs(); return load(reason); }
                    throw error;
                }
                if (serial !== state.serial || view !== state.view) return;
                state.data = data;
                state.loadedAt = Date.now();
                syncStreams();
                renderLive();
                renderScope();
                if (view === 'grid') { buildGrid(); renderGrid(); }
                else renderList();
                if (data?.truncated) setStatus('Có quá nhiều phòng để hiện cùng lúc. Hãy chọn từng chi nhánh.', 'warn');
                else if (foreground) setStatus('');
            } catch (error) {
                if (serial === state.serial) setStatus(error?.message || 'Không thể tải phòng trống.', 'error');
            } finally {
                if (serial === state.serial) host.classList.remove('loading');
            }
        }

        host.querySelectorAll('[data-free-view]').forEach(button => button.addEventListener('click', () => {
            if (button.dataset.freeView === state.view) return;
            state.view = button.dataset.freeView;
            savePrefs();
            syncView();
            if (state.view === 'list') renderDays();
            load('view');
        }));
        $('[data-free-prev]').addEventListener('click', () => {
            const previous = addDays(state.from, -7);
            state.from = previous < today ? today : previous;
            syncView();
            load('range');
        });
        $('[data-free-next]').addEventListener('click', () => { state.from = addDays(state.from, 7); syncView(); load('range'); });
        $('[data-free-today]').addEventListener('click', () => { state.from = today; syncView(); viewport.scrollTop = 0; load('range'); });
        $('[data-free-narrow]').addEventListener('click', () => { state.width = clamp(state.width - 30, MIN_WIDTH, MAX_WIDTH); savePrefs(); syncView(); });
        $('[data-free-wide]').addEventListener('click', () => { state.width = clamp(state.width + 30, MIN_WIDTH, MAX_WIDTH); savePrefs(); syncView(); });
        daysBox.addEventListener('click', event => {
            const button = event.target.closest('[data-date]');
            if (!button || button.dataset.date === state.date) return;
            state.date = button.dataset.date;
            daysBox.querySelectorAll('[data-date]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
            load('date');
        });
        scopeSelect.addEventListener('change', () => { state.scope = scopeSelect.value; savePrefs(); load('scope'); });
        onlyBox.addEventListener('change', () => { state.onlyFree = onlyBox.checked; savePrefs(); renderList(); });

        // ---- real time ------------------------------------------------------------------------
        // 1. Any booking, cancel, check-out or room lock pushed by the server reloads within a moment.
        //    The page itself listens to its own branch; this view also listens to the other branches it
        //    shows (at most a few extra connections), so "Tất cả chi nhánh" is live too.
        // 2. Every minute the windows are recomputed against the clock: time that has passed drops off,
        //    a window that falls under 2 hours disappears, and the red "now" line moves.
        // 3. A short poll and a reload when the phone comes back to the page catch anything missed.
        function scheduleRealtime() {
            if (!state.active) return;
            clearTimeout(state.changeTimer);
            state.changeTimer = setTimeout(() => load('realtime'), 300);
        }
        document.addEventListener('delong:operations-change', scheduleRealtime);
        document.addEventListener('visibilitychange', () => { if (!document.hidden && state.active) load('realtime'); });
        global.addEventListener?.('focus', () => { if (state.active && Date.now() - state.loadedAt > 5000) load('realtime'); });

        function pagePropertyId() {
            try { return JSON.parse(document.getElementById('calendar-page-data')?.textContent || '{}').propertyId || ''; } catch { return ''; }
        }
        function syncStreams() {
            if (!state.active || typeof EventSource === 'undefined') return;
            const own = String(pagePropertyId()).toLowerCase();
            const wanted = (state.data?.properties || []).map(property => String(property.id))
                .filter(id => id.toLowerCase() !== own).slice(0, MAX_EXTRA_STREAMS);
            state.streams.forEach((source, id) => { if (!wanted.includes(id)) { source.close(); state.streams.delete(id); } });
            wanted.forEach(id => {
                if (state.streams.has(id)) return;
                const source = new EventSource(`/api/admin/properties/${encodeURIComponent(id)}/operations/stream`);
                source.addEventListener('operations', scheduleRealtime);
                state.streams.set(id, source);
            });
        }
        function closeStreams() {
            state.streams.forEach(source => source.close());
            state.streams.clear();
        }

        function renderLive() {
            const box = $('[data-free-live]');
            const text = $('[data-free-live-text]');
            if (!state.loadedAt) return;
            const tz = state.data?.properties?.[0]?.timeZoneId;
            const clock = value => tz ? timeText(value, tz) : new Date(value).toTimeString().slice(0, 5);
            const stale = Date.now() - state.loadedAt > POLL_MS * 3;
            box.classList.toggle('is-stale', stale);
            text.textContent = stale
                ? `Mất kết nối, dữ liệu lúc ${clock(state.loadedAt)} · đang thử lại`
                : `Trực tiếp · bây giờ ${clock(Date.now())} · cập nhật lúc ${clock(state.loadedAt)}`;
        }

        function tick() {
            if (!state.active) return;
            const tz = state.data?.properties?.[0]?.timeZoneId;
            const current = tz ? dateKeyIn(Date.now(), tz) : localToday();
            if (current > today) {
                // Past midnight: the first row moves on to the new day.
                const followToday = state.from === today;
                today = current;
                if (followToday || state.from < today) state.from = today;
                if (state.date < today) state.date = today;
                syncView();
                if (state.view === 'list') renderDays();
                load('date');
                return;
            }
            if (state.data) {
                if (state.view === 'grid') { buildGrid(); renderGrid(); }
                else renderList();
            }
            renderLive();
        }
        function startClock() {
            clearTimeout(state.clockTimer);
            // Tick on the minute boundary so the times shown change together with the phone's clock.
            const wait = MINUTE - (Date.now() % MINUTE) + 50;
            state.clockTimer = setTimeout(() => { tick(); startClock(); }, wait);
        }

        function activate() {
            if (state.active) return;
            state.active = true;
            syncView();
            if (state.view === 'list') renderDays();
            load('activate');
            clearInterval(state.pollTimer);
            state.pollTimer = setInterval(() => { if (!document.hidden) load('poll'); }, POLL_MS);
            startClock();
        }
        function deactivate() {
            state.active = false;
            clearInterval(state.pollTimer);
            clearTimeout(state.clockTimer);
            state.pollTimer = null;
            state.clockTimer = null;
            closeStreams();
        }

        return { activate, deactivate };
    }

    global.DeLongCalendarFree = { create, freeSlots, freeWindows, windowsByDay, windowLabel };
})(window);
