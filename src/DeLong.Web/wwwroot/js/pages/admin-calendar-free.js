// "Phòng trống": a read-only list of the free time left in every room on one day, for answering
// guests quickly on the phone or in chat. Nothing here can book, edit or lock: it only reads the
// same overview API as "Tổng quan" (rooms of the user's branches) and shows no guest data.
// Each room, and the whole day, can be copied as plain text to paste into Zalo / Messenger.
(function (global) {
    const STORAGE_KEY = 'delong.calendar.free';
    const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    // A free gap shorter than this is not worth offering to a guest.
    const MIN_FREE_MINUTES = 60;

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
    function dayLabel(key) {
        const date = parseKey(key);
        return `${WEEKDAYS[date.getUTCDay()]} ${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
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
    function priceText(value) {
        const amount = Number(value || 0);
        if (!amount) return '';
        if (amount >= 1000 && amount % 1000 === 0) return `${amount / 1000}k`;
        return new Intl.NumberFormat('vi-VN').format(amount);
    }
    function minutes(range) {
        return (new Date(range.endUtc).getTime() - new Date(range.startUtc).getTime()) / 60000;
    }

    // One room on one day → the slots a guest can still take.
    // whole: the slot is entirely free (offer it at its price); otherwise list the free gaps in it.
    function freeSlots(room, timeZone, options) {
        const day = (room.calendar || [])[0];
        if (!day) return [];
        // Time already past is not on offer; round "now" up to the next quarter hour (11:57 → 12:00).
        const quarter = 15 * 60000;
        const now = Math.ceil((options?.now ?? Date.now()) / quarter) * quarter;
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
        const today = options.today || toKey(new Date());
        const state = {
            date: today,
            scope: typeof prefs.scope === 'string' ? prefs.scope : '',
            onlyFree: prefs.onlyFree !== false,
            data: null,
            active: false,
            loading: false,
            serial: 0,
            pollTimer: null,
            changeTimer: null
        };

        host.innerHTML = [
            '<div class="cal-free-toolbar">',
            '  <div class="cal-free-days" data-free-days role="group" aria-label="Chọn ngày"></div>',
            '  <div class="cal-free-filters">',
            '    <label class="cal-free-scope" data-free-scope-wrap hidden><select data-free-scope aria-label="Chi nhánh"></select></label>',
            '    <label class="cal-free-only"><input type="checkbox" data-free-only> Chỉ phòng còn trống</label>',
            '    <button type="button" class="cal-free-copy-all" data-free-copy-all>Sao chép cả ngày</button>',
            '  </div>',
            '</div>',
            '<div class="cal-free-status" data-free-status role="status"></div>',
            '<div class="cal-free-list" data-free-list></div>',
            '<p class="cal-free-note">Chỉ để xem và tư vấn: giờ trống tính theo lịch hiện tại, giá là giá khung giờ chưa gồm ưu đãi. Đặt phòng ở tab Từng phòng hoặc Tổng quan.</p>'
        ].join('');

        const $ = selector => host.querySelector(selector);
        const daysBox = $('[data-free-days]');
        const list = $('[data-free-list]');
        const statusBox = $('[data-free-status]');
        const scopeWrap = $('[data-free-scope-wrap]');
        const scopeSelect = $('[data-free-scope]');
        const onlyBox = $('[data-free-only]');
        onlyBox.checked = state.onlyFree;

        function savePrefs() { writePrefs({ scope: state.scope, onlyFree: state.onlyFree }); }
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
                button.append(el('b', '', i === 0 ? 'Hôm nay' : i === 1 ? 'Ngày mai' : WEEKDAYS[date.getUTCDay()]),
                    el('small', '', `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`));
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

        function rooms() {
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

        function render() {
            const entries = rooms();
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
            list._multi = multi;
        }

        async function load(reason) {
            if (!state.active) return;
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
                    if (state.scope) { state.scope = ''; savePrefs(); return load(reason); }
                    throw error;
                }
                if (serial !== state.serial) return;
                state.data = data;
                renderScope();
                render();
                if (data?.truncated) setStatus('Có quá nhiều phòng để hiện cùng lúc. Hãy chọn từng chi nhánh.', 'warn');
                else if (foreground) setStatus('');
            } catch (error) {
                if (serial === state.serial) setStatus(error?.message || 'Không thể tải phòng trống.', 'error');
            } finally {
                if (serial === state.serial) host.classList.remove('loading');
            }
        }

        daysBox.addEventListener('click', event => {
            const button = event.target.closest('[data-date]');
            if (!button || button.dataset.date === state.date) return;
            state.date = button.dataset.date;
            daysBox.querySelectorAll('[data-date]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
            load('date');
        });
        scopeSelect.addEventListener('change', () => { state.scope = scopeSelect.value; savePrefs(); load('scope'); });
        onlyBox.addEventListener('change', () => { state.onlyFree = onlyBox.checked; savePrefs(); render(); });
        list.addEventListener('click', event => {
            const button = event.target.closest('[data-copy]');
            const entry = button ? list._entries?.[Number(button.dataset.copy)] : null;
            if (!entry) return;
            copy(`Phòng trống ${dayLabel(state.date)}:\n${roomText(entry, false)}`, `Đã sao chép giờ trống ${entry.room.roomName}.`);
        });
        $('[data-free-copy-all]').addEventListener('click', () => {
            const entries = rooms().filter(entry => entry.slots.length);
            if (!entries.length) { setStatus('Ngày này không còn phòng trống để sao chép.', 'warn'); return; }
            const multi = (state.data?.properties || []).length > 1;
            copy(`Phòng trống ${dayLabel(state.date)}:\n${entries.map(entry => roomText(entry, multi)).join('\n')}`, `Đã sao chép ${entries.length} phòng còn trống.`);
        });

        document.addEventListener('delong:operations-change', () => {
            if (!state.active) return;
            clearTimeout(state.changeTimer);
            state.changeTimer = setTimeout(() => load('realtime'), 600);
        });
        document.addEventListener('visibilitychange', () => { if (!document.hidden && state.active) load('realtime'); });

        function activate() {
            if (state.active) return;
            state.active = true;
            renderDays();
            load('activate');
            clearInterval(state.pollTimer);
            state.pollTimer = setInterval(() => { if (!document.hidden) load('poll'); }, 30000);
        }
        function deactivate() {
            state.active = false;
            clearInterval(state.pollTimer);
            state.pollTimer = null;
        }

        return { activate, deactivate };
    }

    global.DeLongCalendarFree = { create, freeSlots };
})(window);
