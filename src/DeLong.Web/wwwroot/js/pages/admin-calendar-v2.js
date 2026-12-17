(function () {
    const root = document.getElementById('calendar-page');
    if (!root || root.dataset.calendarV2Page !== 'true') return;

    const pageHead = root.querySelector('.calendar-page-head');
    if (!pageHead) return;

    // Keep the server payload outside the Vue mount root. Retain fallbacks for shells
    // whose payload was already removed while Vue compiled the template.
    const initial = (() => {
        try { return JSON.parse(document.getElementById('calendar-page-data')?.textContent || '{}'); }
        catch { return {}; }
    })();
    const bootVm = root.__delongCalendarVm || root.__vue_app__?._instance?.proxy || null;

    function looksLikeGuid(value) {
        // Property IDs are UUIDv7. Validate the canonical UUID shape without restricting
        // the version nibble to the legacy v1-v5 range.
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '').trim());
    }

    function resolvePropertyId() {
        const query = new URLSearchParams(window.location.search);
        const candidates = [
            initial.propertyId,
            root.dataset.propertyId,
            bootVm?.propertyId,
            query.get('propertyId'),
            document.querySelector('[data-property-switcher]')?.value
        ];
        for (const candidate of candidates) {
            if (looksLikeGuid(candidate)) return String(candidate).trim();
        }

        // The admin shell always renders property-scoped links, even when there is only one property
        // and therefore no property switcher. This gives V2 a server-rendered source of truth without
        // depending on private Vue internals.
        for (const anchor of document.querySelectorAll('a[href*="propertyId="]')) {
            try {
                const candidate = new URL(anchor.href, window.location.origin).searchParams.get('propertyId');
                if (looksLikeGuid(candidate)) return candidate;
            } catch { }
        }
        return '';
    }

    function todayKeyInZone(zone) {
        try {
            const parts = new Intl.DateTimeFormat('en-CA', {
                timeZone: zone,
                year: 'numeric', month: '2-digit', day: '2-digit'
            }).formatToParts(new Date());
            const get = type => parts.find(part => part.type === type)?.value || '';
            const year = get('year');
            const month = get('month');
            const day = get('day');
            return year && month && day ? `${year}-${month}-${day}` : '';
        } catch {
            return new Date().toISOString().slice(0, 10);
        }
    }

    const propertyId = resolvePropertyId();
    let timeZone = root.dataset.timeZoneId || initial.timeZoneId || bootVm?.timeZoneId || 'Asia/Ho_Chi_Minh';
    const today = root.dataset.today || initial.today || bootVm?.today || todayKeyInZone(timeZone);
    const pageQuery = new URLSearchParams(window.location.search);
    const queryFrom = pageQuery.get('from');
    const queryTo = pageQuery.get('to');
    const startDate = queryFrom || root.dataset.startDate || initial.startDate || bootVm?.startDate || addDays(today, -1);
    const queryRangeDays = queryFrom && queryTo
        ? Math.round((Date.parse(`${queryTo}T00:00:00Z`) - Date.parse(`${queryFrom}T00:00:00Z`)) / 86400000) + 1
        : 0;

    // These are legacy V1 placeholders kept only so the shared Vue booking editor can mount. The base
    // calendar CSS can override the HTML hidden attribute, so force them out of the standalone V2 UI.
    root.querySelectorAll('.calendar-toolbar-card[hidden], .calendar-wrap[hidden]').forEach(element => {
        element.style.setProperty('display', 'none', 'important');
    });

    const state = {
        roomIndex: 0,
        pendingRoomId: pageQuery.get('roomId') || '',
        roomStatus: new Map(),
        roomStatusTimer: null,
        mode: 'room',
        from: startDate,
        days: Math.max(1, Math.min(31, queryRangeDays > 0 ? queryRangeDays : Number(root.dataset.rangeDays || initial.rangeDays || 10))),
        loading: false,
        queued: false,
        queuedReason: '',
        data: null,
        rooms: Array.isArray(initial.rooms) ? initial.rooms : [],
        colors: initial.calendarDisplaySettings || bootVm?.calendarColors || {},
        renderedView: '',
        renderedSignature: '',
        requestSerial: 0,
        pollTimer: null
    };

    const dailySummary = window.DeLongCalendarDailySummary?.create({ propertyId, timeZone, openBooking });

    const panel = document.createElement('section');
    panel.className = 'calendar-v2-panel';
    panel.dataset.calendarV2Panel = 'true';
    panel.innerHTML = [
        '<div class="calendar-v2-modebar" role="group" aria-label="Kiểu xem lịch"><button type="button" data-v2-mode="today" aria-pressed="false">Hôm nay</button><button type="button" data-v2-mode="room" aria-pressed="true">Từng phòng</button><button type="button" data-v2-mode="overview" aria-pressed="false">Tổng quan<span class="calendar-v2-mode-long"> tất cả phòng</span></button><button type="button" data-v2-mode="free" aria-pressed="false">Phòng trống</button></div>',
        '<div class="calendar-v2-overview-host" data-v2-overview hidden></div>',
        '<div class="calendar-v2-overview-host calendar-v2-free-host" data-v2-free hidden></div>',
        '<div class="calendar-v2-overview-host calendar-v2-today-host" data-v2-today hidden></div>',
        '<div class="calendar-v2-roombar">',
        '  <button class="calendar-v2-nav" type="button" data-v2-room-prev aria-label="Phòng trước">‹</button>',
        '  <div class="calendar-v2-roomtitle"><small>PHÒNG</small><strong data-v2-room-name>—</strong><span data-v2-room-meta></span><span data-v2-room-lock-details></span><button class="btn btn-light btn-sm" type="button" data-v2-room-lock hidden>Khóa phòng</button></div>',
        '  <button class="calendar-v2-nav" type="button" data-v2-room-next aria-label="Phòng sau">›</button>',
        '</div>',
        '<div class="calendar-v2-roompicker" data-v2-roompicker><label class="calendar-v2-roomsearch"><input type="search" data-v2-room-search placeholder="Tìm phòng… (phím /)" autocomplete="off" aria-label="Tìm phòng theo tên hoặc mã"></label><div class="calendar-v2-roomchips" data-v2-room-chips role="group" aria-label="Chọn nhanh phòng"></div><small class="calendar-v2-roomhint">Phím ← → để đổi phòng</small></div>',
        '<div class="calendar-v2-datebar">',
        '  <div><strong data-v2-range>—</strong><span>Cuộn dọc để xem ngày · bấm phần trống để tạo booking · bấm phần đã đặt để mở chi tiết</span></div>',
        '  <div class="calendar-v2-date-tools"><label class="calendar-date-range"><span>Khoảng ngày</span><input type="text" data-v2-date-range aria-label="Chọn ngày bắt đầu và ngày kết thúc" placeholder="Chọn khoảng ngày"></label><div class="calendar-v2-date-actions"><button type="button" data-v2-date-prev>‹ 7 ngày</button><button type="button" data-v2-today>Hôm nay</button><button type="button" data-v2-date-next>7 ngày ›</button></div></div>',
        '</div>',
        '<div class="calendar-v2-legend"><span><i class="available"></i>Trống</span><span><i class="partial"></i>Còn trống một phần</span><span><i data-v2-color="unpaid"></i>Chưa thanh toán hết</span><span><i data-v2-color="flexible"></i>Giờ linh động</span><span><i data-v2-color="special"></i>Có ghi chú</span><span><i data-v2-color="mixed"></i>Nhiều khung</span><span><i data-v2-color="requested"></i>Yêu cầu mới</span><span><i data-v2-color="held"></i>Giữ phòng</span><span><i data-v2-color="checkedIn"></i>Đã nhận phòng</span><span><i data-v2-color="locked"></i>Tạm khóa</span></div>',
        '<div class="calendar-v2-status show" data-v2-status>Đang tải lịch phòng…</div>',
        '<div class="calendar-v2-zoom" role="group" aria-label="Kích thước lịch"><span>Kích thước lịch</span><button type="button" data-v2-zoom-out aria-label="Thu nhỏ lịch">−</button><output data-v2-zoom-label aria-live="polite">100%</output><button type="button" data-v2-zoom-in aria-label="Phóng to lịch">+</button><button type="button" data-v2-zoom-fit aria-pressed="false">Vừa màn hình</button></div>',
        '<div class="calendar-v2-scroll" data-v2-scroll></div>'
    ].join('');

    pageHead.after(panel);
    document.documentElement.dataset.calendarV2 = 'booted';

    const roomName = panel.querySelector('[data-v2-room-name]');
    const roomMeta = panel.querySelector('[data-v2-room-meta]');
    const rangeLabel = panel.querySelector('[data-v2-range]');
    const statusBox = panel.querySelector('[data-v2-status]');
    const scroll = panel.querySelector('[data-v2-scroll]');
    let dateRangePicker = null;
    let calendarScale = 1;
    let fitCalendar = false;
    function applyCalendarScale() {
        panel.style.setProperty('--calendar-scale', String(calendarScale));
        scroll.classList.toggle('calendar-v2-fit', fitCalendar);
        panel.querySelector('[data-v2-zoom-label]').textContent = fitCalendar ? 'Vừa màn hình' : `${Math.round(calendarScale * 100)}%`;
        panel.querySelector('[data-v2-zoom-fit]').setAttribute('aria-pressed', String(fitCalendar));
        panel.querySelector('[data-v2-zoom-out]').disabled = !fitCalendar && calendarScale <= 0.6;
        panel.querySelector('[data-v2-zoom-in]').disabled = !fitCalendar && calendarScale >= 1.4;
    }
    panel.querySelector('[data-v2-zoom-out]').addEventListener('click', () => {
        fitCalendar = false;
        calendarScale = Math.max(0.6, Math.round((calendarScale - 0.1) * 10) / 10);
        applyCalendarScale();
    });
    panel.querySelector('[data-v2-zoom-in]').addEventListener('click', () => {
        fitCalendar = false;
        calendarScale = Math.min(1.4, Math.round((calendarScale + 0.1) * 10) / 10);
        applyCalendarScale();
    });
    panel.querySelector('[data-v2-zoom-fit]').addEventListener('click', () => {
        fitCalendar = !fitCalendar;
        applyCalendarScale();
    });
    applyCalendarScale();

    function updateLegendColors() {
        const legendColors = {
            unpaid: state.colors.unpaidColor || '#C94B4B',
            flexible: state.colors.flexibleTimeColor || '#D6A72C',
            special: state.colors.specialRequestColor || '#7C5CC4',
            mixed: state.colors.mixedSlotColor || '#287D9B',
            held: state.colors.heldColor || '#D39B3C',
            requested: state.colors.requestedColor || '#64748B',
            checkedIn: state.colors.checkedInColor || '#176B63',
            locked: '#64748B'
        };
        panel.querySelectorAll('[data-v2-color]').forEach(icon => {
            icon.style.backgroundColor = legendColors[icon.dataset.v2Color];
        });
    }
    updateLegendColors();

    function showError(message, marker) {
        statusBox.textContent = message;
        statusBox.className = 'calendar-v2-status show error';
        document.documentElement.dataset.calendarV2 = marker || 'error';
    }

    if (!window.DeLongApi) {
        showError('Calendar V2 chưa khởi tạo được API client. Hãy tải lại trang sau khi ứng dụng khởi động xong.', 'missing-api');
        return;
    }
    if (!propertyId) {
        showError('Calendar V2 không đọc được cơ sở hiện tại từ trang quản trị. Vui lòng tải lại trang hoặc chọn lại cơ sở.', 'missing-property');
        return;
    }
    if (!state.from) {
        showError('Calendar V2 không đọc được ngày bắt đầu của lịch.', 'missing-date');
        return;
    }

    function vm() {
        return root.__delongCalendarVm || root.__vue_app__?._instance?.proxy || bootVm || null;
    }

    function rooms() {
        const app = vm();
        const vueRooms = Array.isArray(app?.rooms) ? app.rooms : [];
        const source = vueRooms.length ? vueRooms : state.rooms;
        return source
            .filter(item => item && item.isActive)
            .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0) || String(a.name).localeCompare(String(b.name)));
    }

    async function ensureRooms() {
        if (rooms().length) return true;
        statusBox.textContent = 'Đang tải danh sách phòng…';
        statusBox.className = 'calendar-v2-status show';
        try {
            const response = await DeLongApi.get(`/api/admin/properties/${propertyId}/rooms/`);
            state.rooms = Array.isArray(response) ? response : [];
            if (!rooms().length) {
                showError('Cơ sở hiện tại chưa có phòng đang hoạt động để hiển thị trên Calendar V2.', 'no-rooms');
                return false;
            }
            return true;
        } catch (error) {
            showError(error?.message || 'Không thể tải danh sách phòng của cơ sở hiện tại.', 'rooms-request-error');
            return false;
        }
    }

    function currentRoom() {
        const rows = rooms();
        if (!rows.length) return null;
        if (state.pendingRoomId) {
            const wanted = rows.findIndex(item => item.id === state.pendingRoomId);
            if (wanted >= 0) state.roomIndex = wanted;
            state.pendingRoomId = '';
        }
        state.roomIndex = Math.max(0, Math.min(state.roomIndex, rows.length - 1));
        return rows[state.roomIndex];
    }

    function parseDateKey(key) {
        const [year, month, day] = String(key || '').split('-').map(Number);
        return new Date(Date.UTC(year, month - 1, day));
    }

    function dateKey(date) {
        return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    }

    function addDays(key, amount) {
        const date = parseDateKey(key);
        date.setUTCDate(date.getUTCDate() + amount);
        return dateKey(date);
    }

    function localParts(utcValue) {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).formatToParts(new Date(utcValue));
        const get = type => parts.find(part => part.type === type)?.value || '';
        return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') };
    }

    function localInput(utcValue) {
        const part = localParts(utcValue);
        return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
    }

    function timeText(utcValue) {
        const part = localParts(utcValue);
        return `${part.hour}:${part.minute}`;
    }

    function dateText(key) {
        const value = parseDateKey(key);
        const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'UTC' }).format(value);
        const date = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(value);
        return `${weekday} · ${date}`;
    }

    function segmentStyle(startUtc, endUtc, slotStartUtc, slotEndUtc) {
        const start = new Date(startUtc).getTime();
        const end = new Date(endUtc).getTime();
        const slotStart = new Date(slotStartUtc).getTime();
        const slotEnd = new Date(slotEndUtc).getTime();
        const total = Math.max(1, slotEnd - slotStart);
        const left = Math.max(0, Math.min(100, ((start - slotStart) / total) * 100));
        const right = Math.max(left, Math.min(100, ((end - slotStart) / total) * 100));
        return `left:${left.toFixed(3)}%;width:${Math.max(0.8, right - left).toFixed(3)}%`;
    }

    function bookingVisual(range) {
        const visual = automaticBookingVisual(range);
        if (!range?.isRoomBlock && Number(range?.balanceAmount || 0) > 0) return visual;
        if (!range?.isRoomBlock && ![5, 6].includes(Number(range?.status)) && range?.hasSpecialRequest === true)
            return { key: 'special', color: state.colors.specialRequestColor || '#7C5CC4', label: 'Có yêu cầu đặc biệt' };
        // Giờ linh động / nhiều khung always show their own colour: a manual colour (often the
        // "Đã có khách" colour picked by staff) must not hide them.
        if (visual.key === 'flexible' || visual.key === 'mixed') return visual;
        return !range?.isRoomBlock && range?.displayColor ? { ...visual, color: range.displayColor, manual: true } : visual;
    }

    function automaticBookingVisual(range) {
        const colors = state.colors;
        if (range?.isRoomBlock) return { key: 'locked', color: '#64748B', label: 'Tạm khóa' };
        if (Number(range?.balanceAmount || 0) > 0) return { key: 'unpaid', color: colors.unpaidColor || '#C94B4B', label: 'Chưa thanh toán hết' };
        if (range?.hasSpecialRequest === true) return { key: 'special', color: colors.specialRequestColor || '#7C5CC4', label: 'Có yêu cầu đặc biệt' };
        if (range?.isFlexibleTime === true) return { key: 'flexible', color: colors.flexibleTimeColor || '#D6A72C', label: 'Giờ linh động' };
        if (range?.isMixedSlot === true) return { key: 'mixed', color: colors.mixedSlotColor || '#287D9B', label: 'Booking nhiều khung' };
        if (Number(range?.status) === 0) return { key: 'requested', color: colors.requestedColor || '#64748B', label: 'Yêu cầu' };
        if (Number(range?.status) === 1) return { key: 'held', color: colors.heldColor || '#D39B3C', label: 'Giữ phòng' };
        if (Number(range?.status) === 3) return { key: 'checkedIn', color: colors.checkedInColor || '#176B63', label: 'Đã nhận phòng' };
        return { key: 'confirmed', color: colors.confirmedColor || '#397967', label: Number(range?.status) === 4 ? 'Hoàn tất' : 'Đã xác nhận' };
    }

    function bookingGuestText(range) {
        return [range?.customerName, range?.customerPhone]
            .map(value => String(value || '').trim())
            .filter(Boolean)
            .join(' · ');
    }

    // A slot only carries the part of a stay that falls inside it (12:00–14:00 of an 11:00–14:00
    // stay in a 12:00–15:00 shift). Labels and tooltips must use the real stay times instead.
    function actualStart(range) {
        return range?.bookingStartUtc || range?.startUtc;
    }

    function actualEnd(range) {
        return range?.bookingEndUtc || range?.endUtc;
    }

    function stayTimeText(range) {
        const start = actualStart(range);
        const end = actualEnd(range);
        const from = localParts(start);
        const to = localParts(end);
        const startKey = `${from.year}-${from.month}-${from.day}`;
        const endKey = `${to.year}-${to.month}-${to.day}`;
        if (startKey === endKey) return `${from.hour}:${from.minute}–${to.hour}:${to.minute}`;
        // A stay ending exactly at midnight reads better as "22:00–24:00" than as a second date.
        const nextDay = new Date(Date.parse(`${startKey}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
        if (endKey === nextDay && to.hour === '00' && to.minute === '00') return `${from.hour}:${from.minute}–24:00`;
        return `${from.hour}:${from.minute} ${from.day}/${from.month} → ${to.hour}:${to.minute} ${to.day}/${to.month}`;
    }

    function bookingLabel(range, guestText) {
        const label = document.createElement('span');
        label.className = 'calendar-v2-booking-guest';
        if (!range.isRoomBlock) {
            const time = document.createElement('b');
            time.className = 'calendar-v2-booking-time';
            time.textContent = stayTimeText(range);
            label.appendChild(time);
            if (guestText) label.append(` · ${guestText}`);
        } else label.textContent = guestText;
        return label;
    }

    function visibleSlots(slots) {
        return (slots || []).filter(slot => Number(slot.rateType) !== 2);
    }

    function sameBookingAtBoundary(range, slot, adjacentSlot, direction) {
        if (!range?.bookingId || !slot || !adjacentSlot) return false;
        const touchesCurrentBoundary = direction === 'left'
            ? new Date(range.startUtc).getTime() <= new Date(slot.startUtc).getTime()
            : new Date(range.endUtc).getTime() >= new Date(slot.endUtc).getTime();
        if (!touchesCurrentBoundary) return false;

        return (adjacentSlot.occupied || []).some(adjacent => {
            if (adjacent.bookingId !== range.bookingId) return false;
            return direction === 'left'
                ? new Date(adjacent.endUtc).getTime() >= new Date(adjacentSlot.endUtc).getTime()
                : new Date(adjacent.startUtc).getTime() <= new Date(adjacentSlot.startUtc).getTime();
        });
    }

    async function openBooking(bookingId) {
        const app = vm();
        if (!app || typeof app.openBooking !== 'function') return;
        let booking = Array.isArray(app.bookings) ? app.bookings.find(item => item.id === bookingId) : null;
        if (!booking) {
            try {
                booking = await DeLongApi.get(`/api/admin/properties/${propertyId}/bookings/${bookingId}`);
                if (booking && Array.isArray(app.bookings) && !app.bookings.some(item => item.id === booking.id)) app.bookings.push(booking);
            } catch { return; }
        }
        if (booking) app.openBooking(booking);
    }

    function openFreeRange(slot, freeRange, day) {
        const app = vm();
        const room = currentRoom();
        if (!app || !room || typeof app.openCreate !== 'function' || !app.canManage) return;
        if (room.isBookingLocked) { if(root.dataset.canLockRooms==='true')app.openRoomBookingLock(room);else app.notify('Phòng đang tạm ngừng nhận đặt phòng.', 'error');return; }
        app.openCreate(room, { key: day.date });
        app.selectedLockSlot = { roomId:room.id,rateId:slot.rateId,startUtc:slot.startUtc,endUtc:slot.endUtc };
        app.$nextTick(() => {
            const fullSlot = slot.state === 'available' && Array.isArray(slot.free) && slot.free.length === 1;
            if (fullSlot) {
                app.form.rateId = slot.rateId;
                if (typeof app.applyRate === 'function') app.applyRate();
                return;
            }
            app.form.rateId = '';
            app.form.checkInLocal = localInput(freeRange.startUtc);
            app.form.checkOutLocal = localInput(freeRange.endUtc);
            app.form.roomAmount = Number(slot.price || 0);
            if (typeof app.notify === 'function') app.notify('Đã điền giờ linh hoạt. Giá phòng đang là mức gợi ý và có thể sửa.', 'success');
        });
        // Branch setting "Khóa cả khung": guests cannot book this slot online, staff still can.
        if (slot.overlapLock && typeof app.notify === 'function') app.$nextTick(() =>
            app.notify('Lưu ý: khung này đang khóa với khách đặt online vì bị booking khác lấn sang. Bạn vẫn có thể tạo booking tay.', 'warning'));
    }

    function completedBookingsForSlot(slot) {
        const app = vm();
        const room = currentRoom();
        if (!app || !room || !Array.isArray(app.bookings)) return [];
        const slotStart = new Date(slot.startUtc).getTime();
        const slotEnd = new Date(slot.endUtc).getTime();
        return app.bookings
            .filter(booking => booking.roomId === room.id && Number(booking.status) === 4 &&
                !(slot.occupied || []).some(range => range.bookingId === booking.id) &&
                new Date(booking.checkInUtc).getTime() < slotEnd && slotStart < new Date(booking.checkOutUtc).getTime())
            .map(booking => ({
                bookingId: booking.id,
                bookingStartUtc: booking.checkInUtc,
                bookingEndUtc: booking.checkOutUtc,
                startUtc: new Date(Math.max(slotStart, new Date(booking.checkInUtc).getTime())).toISOString(),
                endUtc: new Date(Math.min(slotEnd, new Date(booking.checkOutUtc).getTime())).toISOString(),
                customerName: booking.customerName,
                customerPhone: booking.customerPhone,
                status: booking.status, balanceAmount: booking.balanceAmount, displayColor: booking.displayColor,
                hasSpecialRequest: !!String(booking.note || '').trim(),
                isFlexibleTime: booking.isFlexibleTime ?? (Number(booking.type) === 0 && !booking.roomRateId && Number(booking.rateSegmentCount || 0) === 0),
                isMixedSlot: booking.isMixedSlot ?? (Number(booking.rateSegmentCount || 0) > 1)
            }));
    }

    function renderSlot(slot, day, previousSlot, nextSlot) {
        const cell = document.createElement('div');
        cell.className = `calendar-v2-slot state-${slot.state}`;
        cell.addEventListener('click',event=>{
            if(!currentRoom()?.isBookingLocked || root.dataset.canLockRooms!=='true')return;
            if (event.target.closest('[data-booking-id]')) return;
            event.preventDefault();event.stopImmediatePropagation();vm()?.openRoomBookingLock(currentRoom());
        },true);

        const track = document.createElement('div');
        track.className = 'calendar-v2-track';
        track.setAttribute('aria-label', `${slot.rateName}: ${slot.state}`);

        (slot.free || []).forEach(range => {
            const segment = document.createElement('button');
            segment.type = 'button';
            segment.className = 'calendar-v2-segment free';
            segment.disabled = currentRoom()?.isBookingLocked === true && root.dataset.canLockRooms!=='true';
            if(currentRoom()?.isBookingLocked)segment.classList.add('room-booking-locked');
            segment.setAttribute('style', segmentStyle(range.startUtc, range.endUtc, slot.startUtc, slot.endUtc));
            segment.title = `Trống ${timeText(range.startUtc)}–${timeText(range.endUtc)} · bấm để tạo booking`;
            segment.addEventListener('click', event => {
                event.stopPropagation();
                openFreeRange(slot, range, day);
            });
            track.appendChild(segment);
        });

        (slot.occupied || []).forEach(range => {
            const segment = document.createElement('button');
            segment.type = 'button';
            const visual = bookingVisual(range);
            segment.className = `calendar-v2-segment occupied booking-${visual.key}`;
            const continuesLeft = sameBookingAtBoundary(range, slot, previousSlot, 'left');
            const continuesRight = sameBookingAtBoundary(range, slot, nextSlot, 'right');
            if (continuesLeft) segment.classList.add('continues-left');
            if (continuesRight) segment.classList.add('continues-right');
            // The stay goes on outside this shift but not into the next column (e.g. it started at
            // 11:00 before a 12:00 shift): square the edge so the bar does not look like it starts here.
            if (!continuesLeft && new Date(actualStart(range)).getTime() < new Date(slot.startUtc).getTime()) segment.classList.add('starts-earlier');
            if (!continuesRight && new Date(actualEnd(range)).getTime() > new Date(slot.endUtc).getTime()) segment.classList.add('ends-later');
            if (continuesLeft || continuesRight) cell.classList.add('has-joined-booking');
            segment.dataset.bookingId = range.bookingId;
            segment.setAttribute('style', segmentStyle(range.startUtc, range.endUtc, slot.startUtc, slot.endUtc));
            segment.style.backgroundColor = visual.color;
            segment.style.backgroundImage = 'none';
            const guestText = bookingGuestText(range);
            const stateText = visual.label;
            segment.title = range.isRoomBlock
                ? `Tạm khóa · ${range.blockReason || ''} · ${stayTimeText(range)}`
                : `${stateText}${guestText ? ` · ${guestText}` : ''} · ${stayTimeText(range)} · bấm để xem booking`;
            segment.setAttribute('aria-label', segment.title);
            if ((guestText || !range.isRoomBlock) && !continuesLeft) segment.appendChild(bookingLabel(range, guestText));
            segment.addEventListener('click', event => {
                event.stopPropagation();
                if (range.isRoomBlock) {
                    if (root.dataset.canLockRooms === 'true') vm()?.openRoomSlotUnlock(currentRoom(),range);
                    else vm()?.notify(range.blockReason || 'Phòng tạm khóa trong thời gian này.', 'info');
                } else openBooking(range.bookingId);
            });
            track.appendChild(segment);
        });

        completedBookingsForSlot(slot).forEach(range => {
            const segment = document.createElement('button');
            segment.type = 'button';
            const visual = bookingVisual(range);
            segment.className = `calendar-v2-segment occupied booking-${visual.key}`;
            segment.dataset.bookingId = range.bookingId;
            segment.setAttribute('style', segmentStyle(range.startUtc, range.endUtc, slot.startUtc, slot.endUtc));
            segment.style.backgroundColor = visual.color;
            segment.style.backgroundImage = 'none';
            const guestText = bookingGuestText(range);
            segment.title = `Hoàn tất${visual.label !== 'Hoàn tất' ? ` · ${visual.label}` : ''}${guestText ? ` · ${guestText}` : ''} · ${stayTimeText(range)} · bấm để xem lịch sử`;
            segment.setAttribute('aria-label', segment.title);
            segment.appendChild(bookingLabel(range, guestText));
            segment.addEventListener('click', event => {
                event.stopPropagation();
                openBooking(range.bookingId);
            });
            track.appendChild(segment);
        });

        const caption = document.createElement('small');
        if (slot.state === 'available') caption.textContent = 'Trống';
        else if (slot.state === 'occupied') caption.textContent = 'Đã kín';
        else {
            const freeText = (slot.free || []).map(range => `${timeText(range.startUtc)}–${timeText(range.endUtc)}`).join(', ');
            caption.textContent = freeText ? `Còn ${freeText}` : 'Còn trống một phần';
        }
        cell.append(track, caption);
        return cell;
    }

    // An overnight stay (22:00–10:30) is drawn on the day it starts, so the next row looked free
    // in the morning. Name it at the start of that next row: "↳ guest đến 10:30".
    function localDateKey(utcValue) {
        const part = localParts(utcValue);
        return `${part.year}-${part.month}-${part.day}`;
    }

    function carryOverRanges(previousDay, day) {
        if (!previousDay || !day) return [];
        const shownToday = new Set();
        visibleSlots(day.slots).forEach(slot => (slot.occupied || []).forEach(range => shownToday.add(`${range.bookingId}|${actualEnd(range)}`)));
        const seen = new Set();
        const result = [];
        visibleSlots(previousDay.slots).forEach(slot => (slot.occupied || []).forEach(range => {
            const key = `${range.bookingId}|${actualEnd(range)}`;
            if (seen.has(key) || shownToday.has(key)) return;
            if (localDateKey(actualEnd(range)) !== day.date || localDateKey(actualStart(range)) >= day.date || timeText(actualEnd(range)) === '00:00') return;
            seen.add(key);
            result.push(range);
        }));
        return result;
    }

    function carryOverBadge(range) {
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'calendar-v2-carry';
        badge.style.setProperty('--carry-color', bookingVisual(range).color);
        const name = range.isRoomBlock ? (range.blockReason || 'Tạm khóa') : (bookingGuestText(range) || 'Khách');
        badge.textContent = `↳ đến ${timeText(actualEnd(range))} · ${name}`;
        badge.title = `${name} ở từ hôm trước (${stayTimeText(range)}), trả phòng ${timeText(actualEnd(range))} hôm nay`;
        if (!range.isRoomBlock) badge.dataset.bookingId = range.bookingId;
        badge.addEventListener('click', event => {
            event.stopPropagation();
            if (!range.isRoomBlock) openBooking(range.bookingId);
        });
        return badge;
    }

    // Stays that touch no shift column on this date (e.g. 15:00–15:30 between two shifts) are
    // listed under the date so the row never looks free while a guest is in the room.
    function outsideSlotBadge(range) {
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'calendar-v2-carry calendar-v2-outside';
        badge.style.setProperty('--carry-color', bookingVisual(range).color);
        const name = range.isRoomBlock ? (range.blockReason || 'Tạm khóa') : (bookingGuestText(range) || 'Khách');
        badge.textContent = `◷ ${stayTimeText(range)} · ${name}`;
        badge.title = `${name} · ${stayTimeText(range)} · ngoài khung giờ của các ca`;
        if (!range.isRoomBlock) badge.dataset.bookingId = range.bookingId;
        badge.addEventListener('click', event => {
            event.stopPropagation();
            if (!range.isRoomBlock) openBooking(range.bookingId);
        });
        return badge;
    }

    function render(data) {
        state.data = data;
        if (data?.timeZoneId) timeZone = data.timeZoneId;
        const room = currentRoom();
        if (room && data) Object.assign(room, { isBookingLocked: data.isBookingLocked, bookingLockReason: data.bookingLockReason, bookingLockedAtUtc: data.bookingLockedAtUtc, bookingLockedByName: data.bookingLockedByName });
        const lockButton = panel.querySelector('[data-v2-room-lock]');
        lockButton.hidden = root.dataset.canLockRooms !== 'true';
        lockButton.textContent = room?.isBookingLocked ? 'Mở khóa' : 'Lịch khóa phòng';
        panel.querySelector('[data-v2-room-lock-details]').textContent = room?.isBookingLocked ? `Đang khóa nhận đơn · ${vm()?.roomLockDetails(room) || ''}` : '';
        roomName.textContent = data?.roomName || room?.name || '—';
        roomMeta.textContent = `${data?.roomCode || room?.code || ''}${room ? ` · tối đa ${room.capacity} khách` : ''}`;
        rangeLabel.textContent = `${dateText(state.from)} → ${dateText(addDays(state.from, state.days - 1))}`;
        statusBox.textContent = '';
        statusBox.className = 'calendar-v2-status';
        const calendar = Array.isArray(data?.calendar) ? data.calendar : [];
        const headerSlots = visibleSlots(calendar[0]?.slots);
        if (!calendar.length || !headerSlots.length) {
            scroll.replaceChildren();
            statusBox.textContent = 'Phòng này chưa có khung giờ / qua đêm đang hoạt động để hiển thị.';
            statusBox.classList.add('show');
            return;
        }

        const table = document.createElement('table');
        table.className = 'calendar-v2-table';
        table.style.setProperty('--calendar-slot-count', String(headerSlots.length));
        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        const dateHead = document.createElement('th');
        dateHead.textContent = 'Ngày · Toàn cơ sở';
        dateHead.classList.add('calendar-day-heading');
        headRow.appendChild(dateHead);
        headerSlots.forEach(slot => {
            const th = document.createElement('th');
            const strong = document.createElement('strong');
            strong.textContent = `${timeText(slot.startUtc)}–${timeText(slot.endUtc)}`;
            const small = document.createElement('small');
            small.textContent = slot.rateName;
            th.append(strong, small);
            headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        calendar.forEach((day, dayIndex) => {
            const tr = document.createElement('tr');
            const th = document.createElement('th');
            th.textContent = dateText(day.date);
            if (dailySummary) { th.classList.add('calendar-day-heading'); th.appendChild(dailySummary.button(day.date)); }
            const carried = carryOverRanges(calendar[dayIndex - 1], day);
            carried.forEach(range => th.appendChild(carryOverBadge(range)));
            (day.outsideSlots || []).filter(range => !carried.some(item => item.bookingId === range.bookingId))
                .forEach(range => th.appendChild(outsideSlotBadge(range)));
            if (day.date === today) th.classList.add('today');
            tr.appendChild(th);
            const byRate = new Map(visibleSlots(day.slots).map(slot => [slot.rateId, slot]));
            headerSlots.forEach((header, index) => {
                const td = document.createElement('td');
                const slot = byRate.get(header.rateId);
                const previousSlot = index > 0 ? byRate.get(headerSlots[index - 1].rateId) : null;
                const nextSlot = index < headerSlots.length - 1 ? byRate.get(headerSlots[index + 1].rateId) : null;
                if (slot) td.appendChild(renderSlot(slot, day, previousSlot, nextSlot));
                else td.innerHTML = '<span class="calendar-v2-missing">—</span>';
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        const position = { left: scroll.scrollLeft, top: scroll.scrollTop, x: window.scrollX, y: window.scrollY };
        const focusedBooking = scroll.contains(document.activeElement) ? document.activeElement?.dataset.bookingId : null;
        scroll.replaceChildren(table);
        scroll.scrollLeft = position.left;
        scroll.scrollTop = position.top;
        if (focusedBooking) {
            [...scroll.querySelectorAll('[data-booking-id]')].find(element => element.dataset.bookingId === focusedBooking)?.focus({ preventScroll: true });
        }
        window.scrollTo(position.x, position.y);
    }

    async function refresh(reason) {
        if (state.mode !== 'room') return;
        if (state.loading) {
            state.queued = true;
            state.queuedReason = reason || 'queued';
            return;
        }
        if (!rooms().length && !await ensureRooms()) return;
        const room = currentRoom();
        if (!room) {
            showError('Cơ sở hiện tại chưa có phòng đang hoạt động để hiển thị trên Calendar V2.', 'no-rooms');
            return;
        }
        const serial = ++state.requestSerial;
        const view = `${room.id}:${state.from}:${state.days}`;
        const foreground = state.renderedView !== view;
        state.loading = true;
        if (foreground) {
            panel.classList.add('loading');
            statusBox.textContent = 'Đang tải lịch phòng…';
            statusBox.className = 'calendar-v2-status show';
        }
        try {
            const query = new URLSearchParams({ from: state.from, days: String(state.days) });
            const [data, colors, summary] = await Promise.all([
                DeLongApi.get(`/api/admin/properties/${propertyId}/operations/availability/rooms/${room.id}?${query}`),
                DeLongApi.get(`/api/admin/properties/${propertyId}/operations/booking-calendar-settings`),
                dailySummary?.load(state.from, state.days)
            ]);
            if (serial === state.requestSerial && view === `${currentRoom()?.id}:${state.from}:${state.days}`) {
                state.colors = colors;
                const history = (vm()?.bookings || []).filter(booking => booking.roomId === room.id && Number(booking.status) === 4);
                const signature = JSON.stringify({ data, colors, summary, history, capacity: room.capacity });
                if (view !== state.renderedView || signature !== state.renderedSignature) {
                    updateLegendColors();
                    render(data);
                    renderRoomChips();
                    state.renderedView = view;
                    state.renderedSignature = signature;
                } else if (statusBox.classList.contains('error')) {
                    statusBox.textContent = '';
                    statusBox.className = 'calendar-v2-status';
                }
            }
            document.documentElement.dataset.calendarV2 = reason || 'loaded';
        } catch (error) {
            showError(error?.message || 'Không thể tải lịch theo khung giờ.', 'request-error');
        } finally {
            state.loading = false;
            panel.classList.remove('loading');
            if (state.queued) {
                const queuedReason = state.queuedReason || 'queued';
                state.queued = false;
                state.queuedReason = '';
                setTimeout(() => refresh(queuedReason), 0);
            }
        }
    }

    function moveRoom(amount) {
        const rows = rooms();
        if (!rows.length) return;
        selectRoom((state.roomIndex + amount + rows.length) % rows.length);
    }

    function selectRoom(index) {
        const rows = rooms();
        if (!rows.length) return;
        state.roomIndex = Math.max(0, Math.min(index, rows.length - 1));
        updateRangeUrl();
        renderRoomChips();
        refresh('room');
    }

    function selectRoomById(roomId) {
        const index = rooms().findIndex(item => item.id === roomId);
        if (index >= 0) selectRoom(index);
        return index >= 0;
    }

    function normalizeSearch(value) {
        return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
    }

    const roomSearch = panel.querySelector('[data-v2-room-search]');
    const roomChips = panel.querySelector('[data-v2-room-chips]');
    function filteredRooms() {
        const term = normalizeSearch(roomSearch.value);
        return rooms()
            .map((room, index) => ({ room, index }))
            .filter(item => !term || normalizeSearch(`${item.room.name} ${item.room.code || ''}`).includes(term));
    }

    function renderRoomChips() {
        const current = currentRoom();
        const items = filteredRooms();
        const fragment = document.createDocumentFragment();
        items.forEach(({ room, index }) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'calendar-v2-roomchip';
            chip.dataset.roomIndex = String(index);
            const status = room.isBookingLocked ? 'locked' : (state.roomStatus.get(room.id) || '');
            if (status) chip.dataset.status = status;
            const active = current?.id === room.id;
            chip.setAttribute('aria-pressed', String(active));
            const dot = document.createElement('i');
            dot.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.textContent = room.name;
            chip.append(dot, label);
            chip.title = `${room.name}${room.code ? ` · ${room.code}` : ''}${status === 'full' ? ' · hôm nay đã kín' : status === 'partial' ? ' · hôm nay còn trống một phần' : status === 'free' ? ' · hôm nay còn trống' : status === 'locked' ? ' · đang khóa' : ''}`;
            fragment.appendChild(chip);
        });
        if (!items.length) {
            const empty = document.createElement('span');
            empty.className = 'calendar-v2-roomchips-empty';
            empty.textContent = 'Không có phòng khớp';
            fragment.appendChild(empty);
        }
        roomChips.replaceChildren(fragment);
        roomChips.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    roomChips.addEventListener('click', event => {
        const chip = event.target.closest('[data-room-index]');
        if (chip) selectRoom(Number(chip.dataset.roomIndex));
    });
    roomSearch.addEventListener('input', renderRoomChips);
    roomSearch.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            const first = filteredRooms()[0];
            if (first) selectRoom(first.index);
            roomSearch.blur();
        } else if (event.key === 'Escape') {
            roomSearch.value = '';
            renderRoomChips();
            roomSearch.blur();
        }
    });
    document.addEventListener('keydown', event => {
        if (state.mode !== 'room' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
        const target = event.target;
        if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"], [role="alertdialog"], .modal-backdrop'))) return;
        if (document.querySelector('.modal-backdrop')) return;
        if (event.key === 'ArrowLeft') { event.preventDefault(); moveRoom(-1); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); moveRoom(1); }
        else if (event.key === '/') { event.preventDefault(); roomSearch.focus(); roomSearch.select(); }
    });

    // Today's occupancy per room colours the quick-pick chips (free / partial / full).
    async function refreshRoomStatus() {
        if (!propertyId || !today) return;
        try {
            const query = new URLSearchParams({ from: today, days: '1', propertyId });
            const data = await DeLongApi.get(`/api/admin/calendar/overview?${query}`);
            const next = new Map();
            (data?.properties || []).forEach(property => (property.rooms || []).forEach(room => {
                const slots = visibleSlots(room.calendar?.[0]?.slots);
                if (!slots.length) return;
                const occupied = slots.filter(slot => slot.state === 'occupied').length;
                const touched = slots.filter(slot => slot.state !== 'available').length;
                next.set(room.roomId, occupied === slots.length ? 'full' : touched ? 'partial' : 'free');
            }));
            state.roomStatus = next;
            renderRoomChips();
        } catch { /* chips still work without status dots */ }
    }
    function scheduleRoomStatus(delay) {
        clearTimeout(state.roomStatusTimer);
        state.roomStatusTimer = setTimeout(refreshRoomStatus, delay);
    }

    function updateRangeUrl() {
        const url = new URL(window.location.href);
        url.searchParams.set('propertyId', propertyId);
        url.searchParams.set('from', state.from);
        url.searchParams.set('to', addDays(state.from, state.days - 1));
        const room = currentRoom();
        if (room) url.searchParams.set('roomId', room.id); else url.searchParams.delete('roomId');
        window.history.replaceState(null, '', url);
    }

    function setRange(from, days, reason) {
        state.from = from;
        state.days = Math.max(1, Math.min(31, Number(days || state.days)));
        dateRangePicker?.setDate([state.from, addDays(state.from, state.days - 1)], false);
        updateRangeUrl();
        refresh(reason);
    }

    panel.querySelector('[data-v2-room-lock]').addEventListener('click', () => {
        if (currentRoom()?.isBookingLocked) vm()?.openRoomBookingLock(currentRoom());
        else window.location.href = `/Admin/RoomBlocks?propertyId=${propertyId}&roomId=${currentRoom().id}`;
    });
    document.addEventListener('delong:room-lock-updated', () => refresh('room-lock'));
    panel.querySelector('[data-v2-room-prev]').addEventListener('click', () => moveRoom(-1));
    panel.querySelector('[data-v2-room-next]').addEventListener('click', () => moveRoom(1));
    panel.querySelector('[data-v2-date-prev]').addEventListener('click', () => setRange(addDays(state.from, -7), state.days, 'date'));
    panel.querySelector('[data-v2-date-next]').addEventListener('click', () => setRange(addDays(state.from, 7), state.days, 'date'));
    panel.querySelector('[data-v2-today]').addEventListener('click', () => setRange(today ? addDays(today, -1) : state.from, state.days, 'today'));

    dateRangePicker = window.DeLongCalendarRangePicker?.create(panel.querySelector('[data-v2-date-range]'), {
        startDate: state.from,
        endDate: addDays(state.from, state.days - 1),
        maxDays: 31,
        onApply: range => setRange(range.from, range.days, 'range'),
        onError: message => {
            statusBox.textContent = message;
            statusBox.className = 'calendar-v2-status show error';
        }
    });

    document.addEventListener('delong:operations-change', event => {
        if (event.detail?.propertyId && event.detail.propertyId !== propertyId) return;
        scheduleRoomStatus(800);
        const changedRoomId = event.detail?.roomId;
        if (changedRoomId && changedRoomId !== currentRoom()?.id) return;
        refresh('realtime');
        setTimeout(() => refresh('realtime-settled'), 500);
    });
    window.addEventListener('focus', () => refresh('focus'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh('visible'); });
    state.pollTimer = setInterval(() => { if (!document.hidden) refresh('poll'); }, 15000);
    window.addEventListener('beforeunload', () => {
        if (state.pollTimer) clearInterval(state.pollTimer);
        dateRangePicker?.destroy();
    }, { once: true });

    // ---- "Tổng quan tất cả phòng": every room of the user's branches on one pinch/pan grid ----
    const overviewHost = panel.querySelector('[data-v2-overview]');
    const modeStorageKey = 'delong.calendar.v2.mode';
    let overview = null;

    // The booking dialogs belong to this page's branch. A tap on another branch's room reloads the calendar
    // in that branch, still on the overview, and the overview re-opens the same cell there (see handOff in
    // admin-calendar-overview.js), so one tap still ends in the dialog instead of on "Từng phòng".
    function overviewUrl(targetPropertyId) {
        const url = new URL('/Admin/CalendarV2', window.location.origin);
        url.searchParams.set('propertyId', targetPropertyId);
        url.searchParams.set('view', 'overview');
        return `${url.pathname}${url.search}`;
    }

    // The Vue app and the room list load in parallel with the overview grid; wait for both briefly.
    async function appReady() {
        for (let attempt = 0; attempt < 40; attempt++) {
            const app = vm();
            if (app && typeof app.openCreate === 'function' && typeof app.openBooking === 'function') break;
            await new Promise(resolve => setTimeout(resolve, 150));
        }
        return !!vm() && await ensureRooms();
    }

    async function useRoomFromOverview(context) {
        if (!await appReady()) return null;
        const index = rooms().findIndex(item => item.id === context.roomId);
        if (index < 0) return null;
        state.pendingRoomId = '';
        state.roomIndex = index;
        return rooms()[index];
    }

    function createOverview() {
        if (overview || !window.DeLongCalendarOverview) return overview;
        overview = window.DeLongCalendarOverview.create(overviewHost, {
            today,
            propertyId,
            handOff: context => { window.location.href = overviewUrl(context.propertyId); },
            onOpenBooking: async context => {
                if (!await appReady()) return;
                openBooking(context.bookingId);
            },
            onOpenFree: async context => {
                if (!await useRoomFromOverview(context)) return;
                openFreeRange(context.slot, context.range, context.day);
            },
            onOpenBlock: async context => {
                const room = await useRoomFromOverview(context);
                if (!room) return;
                if (root.dataset.canLockRooms === 'true') vm()?.openRoomSlotUnlock(room, context.range);
                else vm()?.notify(context.range.blockReason || 'Phòng tạm khóa trong thời gian này.', 'info');
            }
        });
        return overview;
    }

    // "Hôm nay" (phones): one day, every room as a row, slots as columns (admin-calendar-today.js).
    // Same tap actions as the overview; it always shows this page's branch, so no hand-off is needed.
    const todayHost = panel.querySelector('[data-v2-today]');
    let todayView = null;
    function createTodayView() {
        if (todayView || !window.DeLongCalendarToday) return todayView;
        todayView = window.DeLongCalendarToday.create(todayHost, {
            today,
            propertyId,
            onOpenBooking: async context => {
                if (!await appReady()) return;
                openBooking(context.bookingId);
            },
            onOpenFree: async context => {
                if (!await useRoomFromOverview(context)) return;
                openFreeRange(context.slot, context.range, context.day);
            },
            onOpenBlock: async context => {
                const room = await useRoomFromOverview(context);
                if (!room) return;
                if (root.dataset.canLockRooms === 'true') vm()?.openRoomSlotUnlock(room, context.range);
                else vm()?.notify(context.range.blockReason || 'Phòng tạm khóa trong thời gian này.', 'info');
            }
        });
        return todayView;
    }
    const phoneQuery = window.matchMedia('(max-width: 760px)');

    // "Phòng trống": read-only list of free times per room for advising guests (admin-calendar-free.js).
    const freeHost = panel.querySelector('[data-v2-free]');
    let freeView = null;
    function createFreeView() {
        if (!freeView && window.DeLongCalendarFree) freeView = window.DeLongCalendarFree.create(freeHost, { today });
        return freeView;
    }

    function setMode(mode, persist) {
        // "Hôm nay" replaces "Từng phòng" on phones; wider screens keep "Từng phòng".
        if (mode === 'room' && phoneQuery.matches && window.DeLongCalendarToday) mode = 'today';
        if (mode === 'today' && !phoneQuery.matches) mode = 'room';
        state.mode = mode === 'overview' && window.DeLongCalendarOverview ? 'overview'
            : mode === 'free' && window.DeLongCalendarFree ? 'free'
            : mode === 'today' && window.DeLongCalendarToday ? 'today'
            : 'room';
        // Both multi-room views hide the single-room calendar; the free list also hides the colour legend.
        panel.classList.toggle('is-overview', state.mode !== 'room');
        panel.classList.toggle('is-free', state.mode === 'free');
        panel.classList.toggle('is-today', state.mode === 'today');
        root.classList.toggle('calendar-v2-overview-mode', state.mode !== 'room');
        overviewHost.hidden = state.mode !== 'overview';
        freeHost.hidden = state.mode !== 'free';
        todayHost.hidden = state.mode !== 'today';
        panel.querySelectorAll('[data-v2-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.v2Mode === state.mode)));
        if (persist) { try { localStorage.setItem(modeStorageKey, state.mode); } catch { } }
        const url = new URL(window.location.href);
        url.searchParams.set('view', state.mode);
        window.history.replaceState(null, '', url);
        if (state.mode !== 'overview') overview?.deactivate();
        if (state.mode !== 'free') freeView?.deactivate();
        if (state.mode !== 'today') todayView?.deactivate();
        if (state.mode === 'overview') {
            createOverview()?.activate();
        } else if (state.mode === 'free') {
            createFreeView()?.activate();
        } else if (state.mode === 'today') {
            createTodayView()?.activate();
        } else {
            state.renderedView = '';
            refresh('mode');
            scheduleRoomStatus(200);
        }
    }

    function initialMode() {
        const requested = pageQuery.get('view');
        if (['overview', 'room', 'free', 'today'].includes(requested)) return requested;
        try {
            const saved = localStorage.getItem(modeStorageKey);
            if (['overview', 'room', 'free', 'today'].includes(saved)) return saved;
        } catch { }
        // Phones open on "Hôm nay", desktops on the single-room view with the quick picker.
        return phoneQuery.matches ? 'today' : 'room';
    }

    panel.querySelectorAll('[data-v2-mode]').forEach(button => button.addEventListener('click', () => {
        if (button.dataset.v2Mode !== state.mode) setMode(button.dataset.v2Mode, true);
    }));

    document.documentElement.dataset.calendarV2Property = propertyId;
    document.documentElement.dataset.calendarV2 = 'initializing';
    setMode(initialMode(), false);
})();
