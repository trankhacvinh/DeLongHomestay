// "Phòng trống": read-only free times for answering guests quickly on the phone or in chat.
// Nothing here can book, edit or lock, and it shows no guest data.
//
//  - Lịch (default): the Tổng quan grid itself (admin-calendar-overview.js, mode 'free'): same days,
//    rooms, slot columns, zoom and branch picker. Booked time is plain grey; each free window is a
//    green bar labelled "14:00 → 10:30 05/12" across the slot columns. A window is the whole stretch
//    from one checkout to the next check-in, so it can run across days. Under 2 hours is left out.
//  - Danh sách: one day, free time per slot with prices, and copy buttons for Zalo / Messenger.
//
// Real time: bookings pushed by the server reload the view at once (this branch through the page's
// own stream, up to 3 other shown branches through their own streams), the grid follows the clock
// every minute, and a 20 s poll catches anything missed.
(function (global) {
    const STORAGE_KEY = 'delong.calendar.free';
    const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    // A free window shorter than this is not worth offering to a guest.
    const MIN_FREE_MINUTES = 120;
    // Slots are often separated by a short cleaning break (15:00 → 15:30). A free room stays free
    // through such a break, so gaps up to this long between slots do not split a window.
    const SLOT_GAP_MINUTES = 90;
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
    // Free windows = bookable time minus bookings, cut at "now", 2 hours or longer.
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
            view: prefs.view === 'list' ? 'list' : 'grid',
            date: today,
            scope: typeof prefs.scope === 'string' ? prefs.scope : '',
            onlyFree: prefs.onlyFree !== false,
            data: null,
            gridData: null,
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
            '  <div class="cal-free-live" data-free-live aria-live="off"><i></i><span data-free-live-text>Đang kết nối…</span></div>',
            '</div>',
            '<div class="cal-free-toolbar" data-free-list-tools>',
            '  <div class="cal-free-days" data-free-days role="group" aria-label="Chọn ngày"></div>',
            '  <div class="cal-free-filters">',
            '    <label class="cal-free-scope" data-free-scope-wrap hidden><select data-free-scope aria-label="Chi nhánh"></select></label>',
            '    <label class="cal-free-only"><input type="checkbox" data-free-only> Chỉ phòng còn trống</label>',
            '    <button type="button" class="cal-free-copy-all" data-free-copy-all>Sao chép cả ngày</button>',
            '  </div>',
            '</div>',
            '<div class="cal-free-status" data-free-status role="status"></div>',
            '<div class="calendar-v2-overview-host cal-free-grid" data-free-grid></div>',
            '<div class="cal-free-list" data-free-list></div>',
            '<p class="cal-free-note" data-free-note></p>'
        ].join('');

        const $ = selector => host.querySelector(selector);
        const daysBox = $('[data-free-days]');
        const list = $('[data-free-list]');
        const gridHost = $('[data-free-grid]');
        const statusBox = $('[data-free-status]');
        const scopeWrap = $('[data-free-scope-wrap]');
        const scopeSelect = $('[data-free-scope]');
        const onlyBox = $('[data-free-only]');
        const note = $('[data-free-note]');
        onlyBox.checked = state.onlyFree;

        function savePrefs() { writePrefs({ view: state.view, scope: state.scope, onlyFree: state.onlyFree }); }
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

        // ---- Lịch: the Tổng quan grid in free mode -----------------------------------------------
        let grid = null;
        function ensureGrid() {
            if (grid || !global.DeLongCalendarFreeGrid) return grid;
            grid = global.DeLongCalendarFreeGrid.create(gridHost, {
                mode: 'free',
                today,
                onData: data => { state.gridData = data; state.loadedAt = Date.now(); syncStreams(); renderLive(); },
                onFreeTap: ({ property, room, window: win, label }) => {
                    const tz = property.timeZoneId;
                    const startDate = dateKeyIn(win.start, tz);
                    const endDate = dateKeyIn(win.end, tz);
                    const start = `${timeText(win.start, tz)} ${dayLabel(startDate)}`;
                    const end = win.openEnd ? 'sau đó vẫn trống' : `${timeText(win.end, tz)}${endDate !== startDate ? ` ${dayLabel(endDate)}` : ''}`;
                    const branch = (state.gridData?.properties || []).length > 1 ? ` (${property.name})` : '';
                    copy(`${room.roomName}${branch} trống từ ${start} đến ${end}`, `Đã sao chép: ${room.roomName} trống ${label}.`);
                }
            });
            return grid;
        }

        function syncView() {
            const isGrid = state.view === 'grid';
            host.querySelectorAll('[data-free-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.freeView === state.view)));
            $('[data-free-list-tools]').hidden = isGrid;
            gridHost.hidden = !isGrid;
            list.hidden = isGrid;
            note.hidden = isGrid;
            note.textContent = 'Chỉ để xem và tư vấn: giờ trống tính theo lịch hiện tại, giá là giá khung giờ chưa gồm ưu đãi. Khoảng dưới 2 tiếng không hiện. Đặt phòng ở tab Từng phòng hoặc Tổng quan.';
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
            const entries = listRooms().filter(entry => entry.slots.length);
            if (!entries.length) { setStatus('Ngày này không còn phòng trống để sao chép.', 'warn'); return; }
            const multi = (state.data?.properties || []).length > 1;
            copy(`Phòng trống ${dayLabel(state.date)}:\n${entries.map(entry => roomText(entry, multi)).join('\n')}`, `Đã sao chép ${entries.length} phòng còn trống.`);
        });

        // ---- Danh sách data ------------------------------------------------------------------------
        async function loadList(reason) {
            if (!state.active || state.view !== 'list') return;
            const serial = ++state.serial;
            const foreground = reason !== 'poll' && reason !== 'realtime';
            if (foreground) { host.classList.add('loading'); setStatus('Đang tải phòng trống…'); }
            try {
                const query = new URLSearchParams({ from: state.date, days: '1' });
                if (state.scope) query.set('propertyId', state.scope);
                let data;
                try {
                    data = await global.DeLongApi.get(`/api/admin/calendar/overview?${query}`);
                } catch (error) {
                    if (state.scope) { state.scope = ''; savePrefs(); return loadList(reason); }
                    throw error;
                }
                if (serial !== state.serial || state.view !== 'list') return;
                state.data = data;
                state.loadedAt = Date.now();
                syncStreams();
                renderLive();
                renderScope();
                renderList();
                if (data?.truncated) setStatus('Có quá nhiều phòng để hiện cùng lúc. Hãy chọn từng chi nhánh.', 'warn');
                else if (foreground) setStatus('');
            } catch (error) {
                if (serial === state.serial) setStatus(error?.message || 'Không thể tải phòng trống.', 'error');
            } finally {
                if (serial === state.serial) host.classList.remove('loading');
            }
        }
        function refresh(reason) {
            if (!state.active) return;
            if (state.view === 'grid') grid?.refresh();
            else loadList(reason);
        }

        host.querySelectorAll('[data-free-view]').forEach(button => button.addEventListener('click', () => {
            if (button.dataset.freeView === state.view) return;
            state.view = button.dataset.freeView;
            savePrefs();
            showView();
        }));
        daysBox.addEventListener('click', event => {
            const button = event.target.closest('[data-date]');
            if (!button || button.dataset.date === state.date) return;
            state.date = button.dataset.date;
            daysBox.querySelectorAll('[data-date]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
            loadList('date');
        });
        scopeSelect.addEventListener('change', () => { state.scope = scopeSelect.value; savePrefs(); loadList('scope'); });
        onlyBox.addEventListener('change', () => { state.onlyFree = onlyBox.checked; savePrefs(); renderList(); });

        // ---- real time ------------------------------------------------------------------------
        // The page's own branch stream already reaches the grid and the list through
        // "delong:operations-change"; other branches being shown get a stream of their own here.
        document.addEventListener('delong:operations-change', () => {
            if (!state.active || state.view !== 'list') return;
            clearTimeout(state.changeTimer);
            state.changeTimer = setTimeout(() => loadList('realtime'), 300);
        });
        document.addEventListener('visibilitychange', () => { if (!document.hidden && state.active && state.view === 'list') loadList('realtime'); });

        function pagePropertyId() {
            try { return JSON.parse(document.getElementById('calendar-page-data')?.textContent || '{}').propertyId || ''; } catch { return ''; }
        }
        function currentData() { return state.view === 'grid' ? state.gridData : state.data; }
        function syncStreams() {
            if (!state.active || typeof EventSource === 'undefined') return;
            const own = String(pagePropertyId()).toLowerCase();
            const wanted = (currentData()?.properties || []).map(property => String(property.id))
                .filter(id => id.toLowerCase() !== own).slice(0, MAX_EXTRA_STREAMS);
            state.streams.forEach((source, id) => { if (!wanted.includes(id)) { source.close(); state.streams.delete(id); } });
            wanted.forEach(id => {
                if (state.streams.has(id)) return;
                const source = new EventSource(`/api/admin/properties/${encodeURIComponent(id)}/operations/stream`);
                source.addEventListener('operations', () => {
                    clearTimeout(state.changeTimer);
                    state.changeTimer = setTimeout(() => refresh('realtime'), 300);
                });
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
            const tz = currentData()?.properties?.[0]?.timeZoneId;
            const clock = value => tz ? timeText(value, tz) : new Date(value).toTimeString().slice(0, 5);
            const stale = Date.now() - state.loadedAt > POLL_MS * 3;
            box.classList.toggle('is-stale', stale);
            text.textContent = stale
                ? `Mất kết nối, dữ liệu lúc ${clock(state.loadedAt)} · đang thử lại`
                : `Trực tiếp · bây giờ ${clock(Date.now())} · cập nhật lúc ${clock(state.loadedAt)}`;
        }

        function tick() {
            if (!state.active) return;
            const tz = currentData()?.properties?.[0]?.timeZoneId;
            const current = tz ? dateKeyIn(Date.now(), tz) : localToday();
            if (current > today) {
                today = current;
                if (state.date < today) state.date = today;
                if (state.view === 'list') { renderDays(); loadList('date'); }
            } else if (state.view === 'list' && state.data) renderList();
            renderLive();
        }
        function startClock() {
            clearTimeout(state.clockTimer);
            const wait = MINUTE - (Date.now() % MINUTE) + 50;
            state.clockTimer = setTimeout(() => { tick(); startClock(); }, wait);
        }

        function showView() {
            syncView();
            if (state.view === 'grid') {
                ensureGrid()?.activate();
            } else {
                grid?.deactivate();
                renderDays();
                loadList('view');
            }
        }

        function activate() {
            if (state.active) return;
            state.active = true;
            showView();
            clearInterval(state.pollTimer);
            state.pollTimer = setInterval(() => { if (!document.hidden && state.view === 'list') loadList('poll'); }, POLL_MS);
            startClock();
        }
        function deactivate() {
            state.active = false;
            grid?.deactivate();
            clearInterval(state.pollTimer);
            clearTimeout(state.clockTimer);
            state.pollTimer = null;
            state.clockTimer = null;
            closeStreams();
        }

        return { activate, deactivate };
    }

    global.DeLongCalendarFree = { create, freeSlots, freeWindows, windowLabel };
})(window);
