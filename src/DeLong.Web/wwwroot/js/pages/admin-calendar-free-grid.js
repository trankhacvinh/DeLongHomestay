// "Phòng trống" grid: laid out exactly like "Tổng quan" (day rows, one block of slot columns per room,
// pinch/Ctrl+wheel zoom, 14 days or a month, branch picker) but it is a separate, read-only view:
// booked time is a plain grey block with no guest data, and each free window of 2 hours or more,
// from now on, is a green bar labelled "14:00 → 10:30 05/12" that runs across the slot columns.
// Tapping a bar copies the free time. It never opens a booking. Tổng quan's code is not touched.
(function (global) {
    const STORAGE_KEY = 'delong.calendar.free.grid';
    const MIN_SCALE = 0.35;
    const MAX_SCALE = 1.6;
    // Below this a slot is too narrow for "11:00–15:40" on one line: times stack and prices hide.
    const COMPACT_SCALE = 0.7;
    const WEEKDAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    const WEEKDAYS_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    const ROOM_COLORS = ['#C97B6B', '#2F5D6B', '#7A8F3C', '#8A5A9E', '#B8873A', '#3D7F8F', '#A35468', '#4F6FA8', '#6B7F5C', '#9A6B3F'];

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
    function monthStart(key) { return `${String(key).slice(0, 7)}-01`; }
    function monthLength(key) {
        const date = parseKey(monthStart(key));
        return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    }
    function addMonths(key, amount) {
        const date = parseKey(monthStart(key));
        date.setUTCMonth(date.getUTCMonth() + amount);
        return toKey(date);
    }
    function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
    function readPrefs(key) {
        try { return JSON.parse(localStorage.getItem(key || STORAGE_KEY) || '{}') || {}; } catch { return {}; }
    }
    function writePrefs(prefs, key) {
        try { localStorage.setItem(key || STORAGE_KEY, JSON.stringify(prefs)); } catch { }
    }

    const timeFormatters = new Map();
    function timeText(utcValue, timeZone) {
        let formatter = timeFormatters.get(timeZone);
        if (!formatter) {
            formatter = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
            timeFormatters.set(timeZone, formatter);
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
    function minutesOfDay(utcValue, timeZone) {
        const [h, m] = timeText(utcValue, timeZone).split(':').map(Number);
        return h * 60 + m;
    }
    function priceText(value) {
        const amount = Number(value || 0);
        if (!amount) return '';
        if (amount >= 1000 && amount % 1000 === 0) return `${amount / 1000}k`;
        return new Intl.NumberFormat('vi-VN').format(amount);
    }
    function visibleSlots(slots) {
        return (slots || []).filter(slot => Number(slot.rateType) !== 2);
    }
    function roomColor(index) { return ROOM_COLORS[index % ROOM_COLORS.length]; }

    // White text vanishes on light booking colours (yellow "Giờ linh động", light oranges).
    // Pick dark or white text from the background's relative luminance.
    function readableText(color) {
        const hex = String(color || '').trim().replace(/^#/, '');
        const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex.slice(0, 6);
        if (!/^[0-9a-f]{6}$/i.test(full)) return null;
        const channel = index => {
            const value = parseInt(full.slice(index, index + 2), 16) / 255;
            return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
        };
        const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
        // Contrast with black beats contrast with white above ~0.18 luminance.
        return luminance > 0.18 ? 'dark' : 'light';
    }

    function create(host, options) {
        options = options || {};
        const prefs = readPrefs();
        const today = options.today || toKey(new Date());
        const state = {
            period: prefs.period === 'month' ? 'month' : '14',
            from: '',
            days: 14,
            scope: typeof prefs.scope === 'string' ? prefs.scope : '',
            scale: clamp(Number(prefs.scale) || 0.8, MIN_SCALE, MAX_SCALE),
            data: null,
            model: [],
            active: false,
            loading: false,
            queued: false,
            serial: 0,
            signature: '',
            pollTimer: null,
            changeTimer: null,
            restoredScroll: false
        };
        resetRange();

        host.innerHTML = [
            '<div class="cal-ov-toolbar">',
            '  <div class="cal-ov-range"><button type="button" class="cal-ov-arrow" data-ov-prev aria-label="Khoảng trước">‹</button><strong data-ov-range-label>—</strong><button type="button" class="cal-ov-arrow" data-ov-next aria-label="Khoảng sau">›</button><button type="button" data-ov-today>Hôm nay</button></div>',
            '  <div class="cal-ov-period" role="group" aria-label="Số ngày hiển thị"><button type="button" data-ov-period="14">14 ngày</button><button type="button" data-ov-period="month">Cả tháng</button></div>',
            '  <div class="cal-ov-pickers"><label class="cal-ov-scope" data-ov-scope-wrap hidden><span>Chi nhánh</span><select data-ov-scope aria-label="Chi nhánh"></select></label>',
            '  <label class="cal-ov-jump"><span>Đến phòng</span><select data-ov-jump aria-label="Đến phòng"><option value="">Đến phòng…</option></select></label></div>',
            '  <div class="cal-ov-zoom" role="group" aria-label="Thu phóng"><button type="button" data-ov-zoom-out aria-label="Thu nhỏ">−</button><output data-ov-zoom-label>80%</output><button type="button" data-ov-zoom-in aria-label="Phóng to">+</button><button type="button" data-ov-fit>Toàn cảnh</button></div>',
            '</div>',
            '<div class="cal-ov-status" data-ov-status role="status">Đang tải tổng quan…</div>',
            '<div class="cal-ov-viewport" data-ov-viewport tabindex="0" aria-label="Lịch tổng quan tất cả phòng. Kéo để di chuyển, chụm hai ngón để thu phóng."><div class="cal-ov-stage" data-ov-stage></div></div>',
            '<p class="cal-ov-hint">Xanh: phòng còn trống từ giờ → đến giờ (bỏ khoảng dưới 2 tiếng) · xám: đã có khách · chạm thanh xanh để sao chép</p>'
        ].join('');
        host.classList.add('is-free-mode');

        const $ = selector => host.querySelector(selector);
        const viewport = $('[data-ov-viewport]');
        const stage = $('[data-ov-stage]');
        const statusBox = $('[data-ov-status]');
        const scopeWrap = $('[data-ov-scope-wrap]');
        const scopeSelect = $('[data-ov-scope]');
        const jumpSelect = $('[data-ov-jump]');

        function savePrefs() {
            writePrefs({ period: state.period, scope: state.scope, scale: Math.round(state.scale * 100) / 100 });
        }

        function resetRange() {
            if (state.period === 'month') {
                state.from = monthStart(today);
                state.days = monthLength(today);
            } else {
                state.from = addDays(today, -1);
                state.days = 14;
            }
        }

        function shiftRange(direction) {
            if (state.period === 'month') {
                state.from = addMonths(state.from, direction);
                state.days = monthLength(state.from);
            } else {
                state.from = addDays(state.from, direction * 14);
            }
            load('range');
        }

        function rangeLabel() {
            const fmt = key => { const d = parseKey(key); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
            if (state.period === 'month') {
                const d = parseKey(state.from);
                return `Tháng ${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
            }
            return `${fmt(state.from)} → ${fmt(addDays(state.from, state.days - 1))}`;
        }

        function setStatus(message, kind) {
            statusBox.textContent = message || '';
            statusBox.className = `cal-ov-status${message ? ' show' : ''}${kind ? ` ${kind}` : ''}`;
        }

        function syncToolbar() {
            $('[data-ov-range-label]').textContent = rangeLabel();
            host.querySelectorAll('[data-ov-period]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.ovPeriod === state.period)));
            $('[data-ov-zoom-label]').textContent = `${Math.round(state.scale * 100)}%`;
            $('[data-ov-zoom-out]').disabled = state.scale <= MIN_SCALE + 0.001;
            $('[data-ov-zoom-in]').disabled = state.scale >= MAX_SCALE - 0.001;
        }

        // ---- data ----------------------------------------------------------------------------
        async function load(reason) {
            if (!state.active) return;
            if (state.loading) { state.queued = true; return; }
            const serial = ++state.serial;
            const foreground = reason !== 'poll' && reason !== 'realtime';
            state.loading = true;
            syncToolbar();
            if (foreground) { host.classList.add('loading'); setStatus('Đang tải phòng trống…'); }
            try {
                const query = new URLSearchParams({ from: state.from, days: String(state.days) });
                if (state.scope) query.set('propertyId', state.scope);
                let data;
                try {
                    data = await global.DeLongApi.get(`/api/admin/calendar/overview?${query}`);
                } catch (error) {
                    // A remembered branch may no longer be assigned to this account: fall back to all branches.
                    if (state.scope) { state.scope = ''; savePrefs(); state.loading = false; return load(reason); }
                    throw error;
                }
                if (serial !== state.serial) return;
                const signature = JSON.stringify(data);
                if (signature !== state.signature || foreground) {
                    state.signature = signature;
                    state.data = data;
                    buildModel();
                    renderScope();
                    renderJump();
                    renderTable();
                }
                options.onData?.(data);
                const roomCount = state.model.length;
                if (!roomCount) setStatus('Không có phòng đang hoạt động trong phạm vi chi nhánh của tài khoản này.');
                else if (data?.truncated) setStatus('Có quá nhiều phòng để hiện cùng lúc. Hãy chọn từng chi nhánh để xem đủ.', 'warn');
                else setStatus('');
            } catch (error) {
                if (serial === state.serial) setStatus(error?.message || 'Không thể tải phòng trống.', 'error');
            } finally {
                state.loading = false;
                host.classList.remove('loading');
                if (state.queued) { state.queued = false; setTimeout(() => load('queued'), 0); }
            }
        }

        function buildModel() {
            const model = [];
            let colorIndex = 0;
            (state.data?.properties || []).forEach((property, propertyIndex) => {
                (property.rooms || []).forEach((room, roomIndex) => {
                    const freeWindows = global.DeLongCalendarFree?.freeWindows ? global.DeLongCalendarFree.freeWindows(room) : [];
                    const columns = [];
                    const seen = new Map();
                    (room.calendar || []).forEach(day => visibleSlots(day.slots).forEach(slot => {
                        if (seen.has(slot.rateId)) return;
                        const column = { rateId: slot.rateId, rateName: slot.rateName, price: slot.price, startUtc: slot.startUtc, endUtc: slot.endUtc,
                            sortKey: minutesOfDay(slot.startUtc, property.timeZoneId) };
                        seen.set(slot.rateId, column);
                        columns.push(column);
                    }));
                    columns.sort((a, b) => a.sortKey - b.sortKey);
                    const days = (room.calendar || []).map(day => {
                        const byRate = new Map(visibleSlots(day.slots).map(slot => [slot.rateId, slot]));
                        return { date: day.date, slots: columns.map(column => byRate.get(column.rateId) || null) };
                    });
                    model.push({
                        freeWindows,
                        key: `${property.id}:${room.roomId}`,
                        property,
                        room,
                        columns,
                        days,
                        color: roomColor(colorIndex++),
                        firstOfProperty: roomIndex === 0 && propertyIndex > 0
                    });
                });
            });
            state.model = model;
        }

        function renderScope() {
            const accessible = state.data?.accessibleProperties || [];
            scopeWrap.hidden = accessible.length < 2;
            const fragment = document.createDocumentFragment();
            const all = document.createElement('option');
            all.value = '';
            all.textContent = 'Tất cả chi nhánh';
            fragment.appendChild(all);
            accessible.forEach(property => {
                const option = document.createElement('option');
                option.value = property.id;
                option.textContent = property.name;
                fragment.appendChild(option);
            });
            scopeSelect.replaceChildren(fragment);
            scopeSelect.value = state.scope;
        }

        function renderJump() {
            const fragment = document.createDocumentFragment();
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = 'Đến phòng…';
            fragment.appendChild(placeholder);
            const multi = (state.data?.properties || []).length > 1;
            let group = null;
            let groupId = '';
            state.model.forEach(item => {
                if (multi && item.property.id !== groupId) {
                    group = document.createElement('optgroup');
                    group.label = item.property.name;
                    groupId = item.property.id;
                    fragment.appendChild(group);
                }
                const option = document.createElement('option');
                option.value = item.key;
                option.textContent = item.room.roomName;
                (multi ? group : fragment).appendChild(option);
            });
            jumpSelect.replaceChildren(fragment);
            jumpSelect.value = '';
        }

        // ---- rendering -----------------------------------------------------------------------
        function el(tag, className, text) {
            const node = document.createElement(tag);
            if (className) node.className = className;
            if (text !== undefined) node.textContent = text;
            return node;
        }

        function renderTable() {
            const position = { left: viewport.scrollLeft, top: viewport.scrollTop };
            const multi = (state.data?.properties || []).length > 1;
            const table = el('table', 'cal-ov-table');
            const thead = el('thead');
            const head1 = el('tr', 'cal-ov-h1');
            const head2 = el('tr', 'cal-ov-h2');
            const corner = el('th', 'cal-ov-corner');
            corner.rowSpan = 2;
            corner.append(el('b', '', 'Thứ'), el('small', '', 'Ngày'));
            head1.appendChild(corner);
            state.model.forEach(item => {
                const span = Math.max(1, item.columns.length);
                const th = el('th', 'cal-ov-room');
                th.colSpan = span;
                th.dataset.roomKey = item.key;
                th.style.setProperty('--room-color', item.color);
                if (readableText(item.color) === 'dark') th.classList.add('on-light');
                if (item.firstOfProperty) th.classList.add('group-start');
                const name = el('span', 'cal-ov-room-name', item.room.roomName);
                th.appendChild(name);
                if (multi) th.appendChild(el('small', 'cal-ov-room-branch', item.property.name));
                if (item.room.isBookingLocked) th.appendChild(el('small', 'cal-ov-room-lock', 'Đang khóa'));
                head1.appendChild(th);
                if (!item.columns.length) {
                    const empty = el('th', 'cal-ov-slot room-start', '—');
                    if (item.firstOfProperty) empty.classList.add('group-start');
                    head2.appendChild(empty);
                }
                item.columns.forEach((column, columnIndex) => {
                    const th2 = el('th', 'cal-ov-slot');
                    if (columnIndex === 0) th2.classList.add('room-start');
                    if (columnIndex === 0 && item.firstOfProperty) th2.classList.add('group-start');
                    const times = el('b');
                    times.append(el('span', '', timeText(column.startUtc, item.property.timeZoneId)), el('span', 'cal-ov-slot-end', `–${timeText(column.endUtc, item.property.timeZoneId)}`));
                    th2.appendChild(times);
                    const price = priceText(column.price);
                    if (price) th2.appendChild(el('small', '', `(${price})`));
                    th2.title = column.rateName || '';
                    head2.appendChild(th2);
                });
            });
            thead.append(head1, head2);
            table.appendChild(thead);

            const tbody = el('tbody');
            const dayCount = state.days;
            for (let dayIndex = 0; dayIndex < dayCount; dayIndex++) {
                const dateKey = addDays(state.from, dayIndex);
                const tr = el('tr');
                const date = parseKey(dateKey);
                const weekday = date.getUTCDay();
                if (dateKey === today) tr.classList.add('today');
                if (weekday === 0 || weekday === 6) tr.classList.add('weekend');
                const th = el('th', 'cal-ov-day');
                const weekdayLabel = el('b');
                weekdayLabel.append(el('span', 'wd-long', WEEKDAYS[weekday]), el('span', 'wd-short', WEEKDAYS_SHORT[weekday]));
                th.append(weekdayLabel, el('small', '', `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`));
                tr.appendChild(th);
                state.model.forEach((item, roomIndex) => {
                    const day = item.days.find(entry => entry.date === dateKey);
                    if (!item.columns.length) {
                        const td = el('td', 'cal-ov-cell room-start missing');
                        if (item.firstOfProperty) td.classList.add('group-start');
                        tr.appendChild(td);
                        return;
                    }
                    tr.appendChild(freeRoomCell(item, roomIndex, day, dateKey));
                });
                tbody.appendChild(tr);
            }
            table.appendChild(tbody);
            stage.replaceChildren(table);
            applyScale();
            if (!state.restoredScroll) {
                state.restoredScroll = true;
                const todayRow = stage.querySelector('tr.today');
                if (todayRow && position.top === 0) viewport.scrollTop = Math.max(0, todayRow.offsetTop - headerHeight() - 4);
            } else {
                viewport.scrollLeft = position.left;
                viewport.scrollTop = position.top;
            }
        }

        // ---- Phòng trống ----------------------------------------------------------------------
        // One cell spans the room's slot columns for the day. A time maps to x by the column it falls
        // in (a cleaning break between two slots maps to the column edge), so blocks line up with the
        // slot headers exactly like in Tổng quan.
        function slotX(day, utcMs) {
            const slots = day.slots;
            const n = slots.length;
            for (let i = 0; i < n; i++) {
                const slot = slots[i];
                if (!slot) continue;
                const start = new Date(slot.startUtc).getTime();
                const end = new Date(slot.endUtc).getTime();
                if (utcMs < start) return i / n;
                if (utcMs <= end) return (i + (utcMs - start) / Math.max(1, end - start)) / n;
            }
            return 1;
        }
        function dayEdges(day) {
            const present = day.slots.filter(Boolean);
            if (!present.length) return null;
            return {
                start: Math.min(...present.map(slot => new Date(slot.startUtc).getTime())),
                end: Math.max(...present.map(slot => new Date(slot.endUtc).getTime()))
            };
        }
        function freeLabel(win, dateKey, timeZone) {
            const api = global.DeLongCalendarFree;
            return api?.windowLabel ? api.windowLabel(win, dateKey, timeZone) : `${timeText(win.start, timeZone)} → ${timeText(win.end, timeZone)}`;
        }
        function freeRoomCell(item, roomIndex, day, dateKey) {
            const tz = item.property.timeZoneId;
            const td = el('td', 'cal-ov-cell cal-ov-freecell room-start');
            td.colSpan = item.columns.length;
            td.style.setProperty('--ov-cols', String(item.columns.length));
            if (item.firstOfProperty) td.classList.add('group-start');
            const edges = day ? dayEdges(day) : null;
            if (!edges) { td.classList.add('missing'); return td; }
            if (item.room.isBookingLocked) {
                td.classList.add('room-locked');
                td.appendChild(el('span', 'cal-ov-free-note', 'Đang khóa'));
                return td;
            }
            const now = Date.now();
            // Time already gone today: a faint hatch, no information.
            if (now > edges.start) {
                const past = el('span', 'cal-ov-past');
                past.style.width = `${slotX(day, Math.min(now, edges.end)) * 100}%`;
                td.appendChild(past);
            }
            // Booked: grey, no guest data. Pieces of one stay in neighbouring slots join into one block.
            const busy = [];
            day.slots.forEach(slot => (slot?.occupied || []).forEach(range => {
                busy.push([new Date(range.startUtc).getTime(), new Date(range.endUtc).getTime()]);
            }));
            busy.sort((a, b) => a[0] - b[0]);
            const merged = [];
            busy.forEach(range => {
                const last = merged[merged.length - 1];
                if (last && slotX(day, range[0]) - slotX(day, last[1]) < 0.0005) last[1] = Math.max(last[1], range[1]);
                else merged.push([...range]);
            });
            merged.forEach(([start, end]) => {
                const left = slotX(day, start);
                const right = slotX(day, end);
                if (right <= left) return;
                const block = el('span', 'cal-ov-busy');
                block.style.left = `${left * 100}%`;
                block.style.width = `${(right - left) * 100}%`;
                block.title = 'Đã có khách';
                td.appendChild(block);
            });
            // Free windows (2 hours or more, from now on), computed over the whole range so a window
            // carries on across days; each row draws the part that falls inside it.
            (item.freeWindows || []).forEach((win, windowIndex) => {
                const start = Math.max(win.start, edges.start);
                const end = Math.min(win.end, edges.end);
                if (end <= start) return;
                const left = slotX(day, start);
                const right = slotX(day, end);
                if (right - left < 0.002) return;
                const startsHere = win.start >= edges.start;
                const bar = el('button', 'cal-ov-freebar');
                bar.type = 'button';
                bar.dataset.r = String(roomIndex);
                bar.dataset.w = String(windowIndex);
                bar.dataset.d = dateKey;
                if (!startsHere) bar.classList.add('from-before');
                if (win.end > edges.end) bar.classList.add('goes-on');
                bar.style.left = `${left * 100}%`;
                bar.style.width = `${(right - left) * 100}%`;
                const label = freeLabel(win, dateKey, tz);
                const endText = win.openEnd ? '…' : freeLabel({ ...win, start: edges.start }, dateKey, tz).split(' → ')[1];
                // A bar narrower than one slot column keeps only its most useful half; the full text is in the tooltip and the copy.
                const narrow = (right - left) * item.columns.length < 0.95;
                if (narrow) bar.classList.add('is-narrow');
                const text = startsHere
                    ? (narrow ? `${timeText(win.start, tz)} →` : label)
                    : (narrow ? `↳ ${endText.split(' ')[0]}` : `↳ đến ${endText}`);
                bar.appendChild(el('span', 'cal-ov-freetext', text));
                bar.title = `${item.room.roomName}: trống ${freeLabel(win, dateKey, tz)}`;
                bar.setAttribute('aria-label', `${item.room.roomName} trống ${freeLabel(win, dateKey, tz)}. Chạm để sao chép.`);
                td.appendChild(bar);
            });
            // A red line at the current time on today's row.
            if (now > edges.start && now < edges.end) {
                const marker = el('span', 'cal-ov-now');
                marker.style.left = `${slotX(day, now) * 100}%`;
                td.appendChild(marker);
            }
            return td;
        }

        function headerHeight() {
            return stage.querySelector('thead')?.offsetHeight || 0;
        }

        // ---- zoom ----------------------------------------------------------------------------
        function applyScale() {
            viewport.style.setProperty('--ov-s', String(state.scale));
            viewport.classList.toggle('is-compact', state.scale < COMPACT_SCALE);
            syncToolbar();
        }

        // The day column and the header rows keep their size; only the cells grow or shrink.
        function fixedEdges() {
            return {
                left: stage.querySelector('th.cal-ov-corner')?.offsetWidth || 0,
                top: headerHeight()
            };
        }
        function scalableSize() {
            const table = stage.querySelector('table');
            const edges = fixedEdges();
            return {
                width: Math.max(1, (table?.offsetWidth || 0) - edges.left),
                height: Math.max(1, (table?.offsetHeight || 0) - edges.top),
                edges
            };
        }

        // Zoom around a point given in viewport coordinates, keeping the cell under it in place.
        function zoomTo(nextScale, focusX, focusY, persist) {
            nextScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
            const fx = focusX ?? viewport.clientWidth / 2;
            const fy = focusY ?? viewport.clientHeight / 2;
            const before = scalableSize();
            const contentX = Math.max(0, viewport.scrollLeft + fx - before.edges.left);
            const contentY = Math.max(0, viewport.scrollTop + fy - before.edges.top);
            state.scale = nextScale;
            applyScale();
            const after = scalableSize();
            viewport.scrollLeft = contentX * (after.width / before.width) + after.edges.left - fx;
            viewport.scrollTop = contentY * (after.height / before.height) + after.edges.top - fy;
            if (persist !== false) savePrefs();
        }

        function fitScale() {
            const size = scalableSize();
            const room = Math.max(1, viewport.clientWidth - size.edges.left - 4);
            return clamp(state.scale * room / size.width, MIN_SCALE, MAX_SCALE);
        }

        let lastZoomAt = 0;
        let clickTimer = null;
        function toggleFit(focusX, focusY) {
            lastZoomAt = Date.now();
            clearTimeout(clickTimer);
            const fit = fitScale();
            const target = Math.abs(state.scale - fit) < 0.02 ? 1 : fit;
            zoomTo(target, focusX, focusY);
        }

        // Pinch resizes the real cells while the fingers move (one layout per frame), so names and
        // times stay sharp and readable instead of the whole picture shrinking and snapping back.
        let pinch = null;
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
            // Two fingers moving together pan the grid.
            viewport.scrollLeft -= info.x - pinch.lastX;
            viewport.scrollTop -= info.y - pinch.lastY;
            pinch.lastX = info.x;
            pinch.lastY = info.y;
        }
        viewport.addEventListener('touchstart', event => {
            if (event.touches.length !== 2) return;
            const info = pinchInfo(event.touches);
            pinch = { startScale: state.scale, startDistance: info.distance, lastX: info.x, lastY: info.y, latest: info, frame: 0 };
            clearTimeout(clickTimer);
        }, { passive: true });
        viewport.addEventListener('touchmove', event => {
            if (!pinch || event.touches.length !== 2) return;
            event.preventDefault();
            pinch.latest = pinchInfo(event.touches);
            if (!pinch.frame) pinch.frame = requestAnimationFrame(pinchFrame);
        }, { passive: false });
        function endPinch() {
            if (!pinch) return;
            if (pinch.frame) cancelAnimationFrame(pinch.frame);
            pinch = null;
            lastZoomAt = Date.now();
            lastTap = 0;
            savePrefs();
        }
        viewport.addEventListener('touchend', event => { if (event.touches.length < 2) endPinch(); });
        viewport.addEventListener('touchcancel', endPinch);
        // Safari fires its own gesture events; keep the page from zooming instead of the grid.
        ['gesturestart', 'gesturechange'].forEach(type => viewport.addEventListener(type, event => event.preventDefault()));

        viewport.addEventListener('wheel', event => {
            if (!event.ctrlKey && !event.metaKey) return;
            event.preventDefault();
            const rect = viewport.getBoundingClientRect();
            zoomTo(state.scale * Math.exp(-event.deltaY * 0.0025), event.clientX - rect.left, event.clientY - rect.top);
        }, { passive: false });

        // Double tap (touch) / double click (mouse) toggles between overview and 100%.
        let lastTap = 0;
        let tapStart = null;
        viewport.addEventListener('touchstart', event => {
            tapStart = event.touches.length === 1 ? { ...touchPoint(event.touches[0]), at: Date.now() } : null;
        }, { passive: true });
        viewport.addEventListener('touchend', event => {
            if (!tapStart || event.touches.length || event.changedTouches.length !== 1) return;
            const end = touchPoint(event.changedTouches[0]);
            const moved = Math.hypot(end.x - tapStart.x, end.y - tapStart.y) > 10;
            if (moved || Date.now() - tapStart.at > 300) { lastTap = 0; return; }
            const now = Date.now();
            if (now - lastTap < 300) {
                event.preventDefault();
                lastTap = 0;
                toggleFit(end.x, end.y);
            } else lastTap = now;
        });
        viewport.addEventListener('dblclick', event => {
            const rect = viewport.getBoundingClientRect();
            toggleFit(event.clientX - rect.left, event.clientY - rect.top);
        });

        stage.addEventListener('click', event => {
            const bar = event.target.closest('.cal-ov-freebar');
            const item = bar ? state.model[Number(bar.dataset.r)] : null;
            const win = item?.freeWindows[Number(bar.dataset.w)];
            if (!win) return;
            // Wait briefly so a double tap (zoom) does not also copy.
            clearTimeout(clickTimer);
            clickTimer = setTimeout(() => {
                if (Date.now() - lastZoomAt < 350) return;
                options.onFreeTap?.({ property: item.property, room: item.room, window: win, date: bar.dataset.d, label: freeLabel(win, bar.dataset.d, item.property.timeZoneId) });
            }, 300);
        });

        function jumpToRoom(key) {
            const header = [...stage.querySelectorAll('th.cal-ov-room')].find(th => th.dataset.roomKey === key);
            if (!header) return;
            const dayColumn = stage.querySelector('th.cal-ov-corner')?.offsetWidth || 0;
            viewport.scrollTo({ left: Math.max(0, header.offsetLeft - dayColumn - 6), behavior: 'smooth' });
            header.classList.remove('flash');
            void header.offsetWidth;
            header.classList.add('flash');
        }

        host.querySelector('[data-ov-prev]').addEventListener('click', () => shiftRange(-1));
        host.querySelector('[data-ov-next]').addEventListener('click', () => shiftRange(1));
        host.querySelector('[data-ov-today]').addEventListener('click', () => { resetRange(); state.restoredScroll = false; load('today'); });
        host.querySelectorAll('[data-ov-period]').forEach(button => button.addEventListener('click', () => {
            if (state.period === button.dataset.ovPeriod) return;
            state.period = button.dataset.ovPeriod;
            resetRange();
            state.restoredScroll = false;
            savePrefs();
            load('period');
        }));
        scopeSelect.addEventListener('change', () => {
            state.scope = scopeSelect.value;
            savePrefs();
            viewport.scrollLeft = 0;
            load('scope');
        });
        jumpSelect.addEventListener('change', () => {
            if (jumpSelect.value) jumpToRoom(jumpSelect.value);
            jumpSelect.value = '';
        });
        host.querySelector('[data-ov-zoom-out]').addEventListener('click', () => zoomTo(state.scale - 0.1));
        host.querySelector('[data-ov-zoom-in]').addEventListener('click', () => zoomTo(state.scale + 0.1));
        host.querySelector('[data-ov-fit]').addEventListener('click', () => zoomTo(fitScale()));

        document.addEventListener('delong:operations-change', () => {
            if (!state.active) return;
            clearTimeout(state.changeTimer);
            state.changeTimer = setTimeout(() => load('realtime'), 600);
        });
        document.addEventListener('visibilitychange', () => { if (!document.hidden && state.active) load('realtime'); });

        // Phòng trống follows the clock: once a minute past time drops off the free windows,
        // a window that falls under 2 hours disappears and the "now" line moves.
        let clockTimer = null;
        function clockTick() {
            clockTimer = setTimeout(() => {
                if (state.active && state.data && !document.hidden) { buildModel(); renderTable(); }
                if (state.active) clockTick();
            }, 60000 - (Date.now() % 60000) + 50);
        }

        function activate() {
            if (state.active) return;
            state.active = true;
            applyScale();
            load('activate');
            clearInterval(state.pollTimer);
            state.pollTimer = setInterval(() => { if (!document.hidden) load('poll'); }, 20000);
            clearTimeout(clockTimer);
            clockTick();
        }
        function deactivate() {
            state.active = false;
            clearInterval(state.pollTimer);
            clearTimeout(clockTimer);
            state.pollTimer = null;
        }

        return { activate, deactivate, refresh: () => load('realtime') };
    }

    global.DeLongCalendarFreeGrid = { create };
})(window);
