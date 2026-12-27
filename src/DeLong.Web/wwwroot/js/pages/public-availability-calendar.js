(function () {
    const calendars = document.querySelectorAll('[data-public-availability-calendar]');
    if (!calendars.length) return;

    const parseDate = value => {
        const [year, month, day] = String(value || '').split('-').map(Number);
        return new Date(Date.UTC(year, month - 1, day));
    };
    const dateKey = value => `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
    const addDays = (value, amount) => { const date = parseDate(value); date.setUTCDate(date.getUTCDate() + amount); return dateKey(date); };
    const localDateKey = (value, timeZone) => {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).formatToParts(value).reduce((result, part) => {
            result[part.type] = part.value;
            return result;
        }, {});
        return `${parts.year}-${parts.month}-${parts.day}`;
    };
    const today = localDateKey(new Date(), 'Asia/Ho_Chi_Minh');
    // Each branch keeps yesterday's row on the calendar until a set time after midnight
    // (default 02:00), so guests can still book last night's overnight slot.
    const defaultDayRolloverMinutes = 120;
    const calendarStartFor = list => {
        const minutes = Math.max(0, ...list.map(room => Number.isFinite(Number(room.dayRolloverMinutes)) ? Number(room.dayRolloverMinutes) : defaultDayRolloverMinutes));
        const start = localDateKey(new Date(Date.now() - minutes * 60000), 'Asia/Ho_Chi_Minh');
        return start < today ? start : today;
    };
    const dateLabel = value => {
        const date = parseDate(value);
        const weekday = date.getUTCDay() === 0 ? 'CN' : `T${date.getUTCDay() + 1}`;
        return `${weekday} - ${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    };
    const isWeekend = value => [0, 6].includes(parseDate(value).getUTCDay());
    // Formatters are created once: building an Intl formatter per slot made large calendars freeze.
    const moneyFormat = new Intl.NumberFormat('vi-VN');
    const money = value => `${moneyFormat.format(Number(value || 0))}đ`;
    // Calendar column heads show the room photo at ~30-48px; the 480px thumb variant saved next to
    // every room card is plenty and much lighter than the 900px card image.
    const headThumbUrl = url => /\/uploads\/rooms\/.+\/card\.webp(\?|$)/.test(url) ? url.replace(/\/card\.webp(?=\?|$)/, '/thumb.webp') : url;
    const roomPhotosUrl = room => `/api/public/rooms/${encodeURIComponent(room.id)}/photos${room.siteSlug ? '?siteSlug=' + encodeURIComponent(room.siteSlug) : ''}`;
    // The page already ships each room's photo URLs, so the album opens without another request
    // (falls back to the per-room photo API for markup rendered before `photos` existed).
    const roomPhotoCount = room => Array.isArray(room?.photos) ? room.photos.length : (room?.coverImageUrl ? 1 : 0);
    const roomAlbum = room => Array.isArray(room?.photos)
        ? { name: room.name, propertyName: room.propertyName, images: room.photos.map(url => ({ cardUrl: url, thumbnailUrl: headThumbUrl(url) })) }
        : roomPhotosUrl(room);
    const roomThumb = room => room?.coverImageUrl?.trim() ? headThumbUrl(room.coverImageUrl.trim()) : '';
    const photoSheet = () => window.DeLongRoomPhotos ? Promise.resolve(window.DeLongRoomPhotos)
        : window.DeLongRoomPhotosLoad ? window.DeLongRoomPhotosLoad() : Promise.reject(new Error('viewer'));
    const timeFormats = new Map();
    const element = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    };

    function createBookingModal() {
        const backdrop = document.createElement('div');
        backdrop.className = 'public-slot-booking-backdrop';
        backdrop.hidden = true;
        backdrop.innerHTML = '<section class="public-slot-booking-modal" role="dialog" aria-modal="true" aria-labelledby="public-slot-booking-title"><header><div><span>ĐẶT PHÒNG</span><h2 id="public-slot-booking-title">Hoàn tất thông tin đặt phòng</h2><p data-booking-modal-summary></p></div><button type="button" data-booking-modal-close aria-label="Đóng form đặt phòng">×</button></header><div class="public-slot-booking-frame-wrap"><div class="public-slot-booking-loading">Đang tải form đặt phòng…</div><iframe data-booking-modal-frame title="Form đặt phòng" loading="eager"></iframe></div></section>';
        document.body.appendChild(backdrop);
        const frame = backdrop.querySelector('[data-booking-modal-frame]');
        const summary = backdrop.querySelector('[data-booking-modal-summary]');
        const loading = backdrop.querySelector('.public-slot-booking-loading');
        // The form is a whole page in the iframe, so it is loaded ahead while the guest is still picking
        // slots: the modal stays invisible (laid out at its real size) until "Đặt phòng" is pressed.
        const prewarmDelayMs = 700;
        const prewarmMaxAgeMs = 3 * 60 * 1000;
        let frameUrl = '';
        let frameLoadedAt = 0;
        let prewarmTimer = 0;
        const isOpen = () => !backdrop.hidden && !backdrop.classList.contains('is-prewarming');
        const loadFrame = url => {
            frameUrl = url;
            frameLoadedAt = 0;
            frame.src = url;
        };
        const reset = () => {
            backdrop.hidden = true;
            backdrop.classList.remove('is-prewarming');
            frame.removeAttribute('src');
            frameUrl = '';
            frameLoadedAt = 0;
        };
        const close = () => {
            clearTimeout(prewarmTimer);
            reset();
            document.body.classList.remove('public-booking-modal-open');
        };
        backdrop.querySelector('[data-booking-modal-close]').addEventListener('click', close);
        frame.addEventListener('load', () => {
            if (!frame.getAttribute('src')) return;
            frameLoadedAt = Date.now();
            loading.hidden = true;
        });
        const saveData = () => navigator.connection?.saveData === true;
        return {
            prewarm(url) {
                clearTimeout(prewarmTimer);
                if (isOpen() || saveData()) return;
                if (!url) {
                    // Selection cleared: drop the prepared form so it never shows stale slots.
                    if (frameUrl) reset();
                    return;
                }
                prewarmTimer = setTimeout(() => {
                    if (isOpen() || url === frameUrl) return;
                    loading.hidden = false;
                    backdrop.classList.add('is-prewarming');
                    backdrop.hidden = false;
                    loadFrame(url);
                }, prewarmDelayMs);
            },
            open(url, text) {
                clearTimeout(prewarmTimer);
                summary.textContent = text;
                const ready = url === frameUrl && (!frameLoadedAt || Date.now() - frameLoadedAt < prewarmMaxAgeMs);
                backdrop.classList.remove('is-prewarming');
                backdrop.hidden = false;
                document.body.classList.add('public-booking-modal-open');
                if (ready) loading.hidden = frameLoadedAt > 0;
                else {
                    loading.hidden = false;
                    loadFrame(url);
                }
                backdrop.querySelector('[data-booking-modal-close]').focus();
            }
        };
    }

    const bookingModal = createBookingModal();

    calendars.forEach(section => {
        const host = section.querySelector('[data-availability-calendar-host]');
        let rooms = [];
        try { rooms = JSON.parse(section.querySelector('[data-availability-rooms]')?.textContent || '[]'); } catch { rooms = []; }

        // Rooms are grouped by property (branch). Several branches => the guest picks which ones to show.
        const groups = [];
        rooms.forEach(room => {
            room.groupKey = room.siteSlug || room.propertyName || '';
            let group = groups.find(item => item.key === room.groupKey);
            if (!group) { group = { key: room.groupKey, name: room.propertyName || 'Cơ sở', rooms: [] }; groups.push(group); }
            group.rooms.push(room);
        });

        const calendarStart = calendarStartFor(rooms);
        const batchSize = 14;
        const rowHeight = 52;
        const overscan = 5;
        const scrollGestureGapMs = 240;
        const requestTimeoutMs = 20000;
        const maxRoomsPerRequest = 24;
        const multiColumnWidth = 92;
        const dateColumnWidth = 104;
        // Phones: size slot columns so one room's first four slots fit the screen without
        // sideways scrolling (more rooms or slots still scroll horizontally).
        const mobileMinColumnWidth = 60;
        const mobileSlotsPerScreen = 4;
        const mobileDateColumnWidth = 60;
        const useMultiRoomLayout = () => (wideQuery.matches || groupRooms().every(room => room.mobileAllRooms !== false)) && groupRooms().length > 1;
        const branchStorageKey = 'delong.publicCalendar.branches';
        const wideQuery = window.matchMedia('(min-width: 761px)');
        const defaultPolicy = { publicMaxConsecutiveSlotDays: 3, multiSlotDiscountTiers: [] };
        const state = {
            roomIndex: 0,
            multi: false,
            activeGroups: new Set(),
            roomData: new Map(),
            timeZone: 'Asia/Ho_Chi_Minh',
            dates: [],
            nextFrom: calendarStart,
            loading: false,
            requestVersion: 0,
            renderQueued: false,
            batchRequestedInGesture: false,
            lastScrollInputAt: 0,
            selected: [],
            selectedRoomId: null,
            renderVersion: 0,
            rowCache: new Map(),
            rowCacheVersion: -1,
            renderedRange: '',
            abort: null,
            policies: new Map(),
            policy: defaultPolicy,
            // Early check-in / late checkout chosen for the current selection ({ key, checkInUtc, checkOutUtc, fee }).
            extension: null
        };

        host.innerHTML = `
            <fieldset class="public-v2-branches" data-calendar-branches hidden><legend>Chọn cơ sở để xem lịch</legend><div class="public-v2-branch-actions"><button type="button" data-branch-all>Chọn tất cả</button><button type="button" data-branch-none>Bỏ chọn</button></div><div class="public-v2-branch-list" data-branch-list></div></fieldset>
            <div class="public-v2-roompicker" data-calendar-roombar><div class="public-v2-roomcard"><button type="button" class="public-v2-roomcard-photo" data-room-photo-current><img data-room-cover alt="" hidden><em data-room-photo-count hidden></em></button><div class="public-v2-roomcard-copy"><small data-room-position>PHÒNG</small><strong data-room-name>—</strong><span data-room-meta></span></div><div class="public-v2-roomcard-nav"><button type="button" data-room-prev aria-label="Phòng trước">‹</button><button type="button" data-room-next aria-label="Phòng tiếp theo">›</button></div></div><div class="public-v2-roomstrip" data-room-strip role="group" aria-label="Chọn phòng"></div></div>
            <div class="public-v2-roomsbar" data-rooms-overview hidden><span data-rooms-overview-text></span><button type="button" data-room-all-open>Xem ảnh &amp; chọn phòng</button></div>
            <div class="public-v2-legend"><span><i class="available"></i>Còn trống</span><span><i class="selected"></i>Đang chọn</span><span><i class="partial"></i>Trống một phần</span><span><i class="occupied"></i>Đã có khách</span><span class="public-v2-legend-hint" data-calendar-hint hidden>Chọn một khung, rồi nối tiếp các khung liền sau của cùng phòng.</span></div>
            <div class="public-v2-status" data-calendar-status></div>
            <div class="public-v2-viewport-shell">
                <div class="public-v2-viewport" data-calendar-viewport tabindex="0" aria-label="Lịch phòng, kéo xuống để xem thêm ngày"><div class="public-v2-grid-head" data-calendar-head></div><div class="public-v2-virtual-spacer" data-calendar-top></div><div class="public-v2-virtual-rows" data-calendar-rows></div><div class="public-v2-virtual-spacer" data-calendar-bottom></div></div>
                <div class="public-v2-load-sentinel" data-calendar-sentinel role="status" aria-live="polite"><span>Đang tải thêm ngày…</span></div>
            </div>
            <div class="public-v2-selection" data-calendar-selection hidden><div><small data-selection-label></small><strong data-selection-total></strong></div><button type="button" class="clear" data-selection-clear>Xóa</button><button type="button" class="book" data-selection-book>Đặt phòng</button></div>`;
        const branchBox = host.querySelector('[data-calendar-branches]');
        const branchList = host.querySelector('[data-branch-list]');
        const roombar = host.querySelector('[data-calendar-roombar]');
        const name = host.querySelector('[data-room-name]');
        const meta = host.querySelector('[data-room-meta]');
        const cover = host.querySelector('[data-room-cover]');
        const coverButton = host.querySelector('[data-room-photo-current]');
        const coverCount = host.querySelector('[data-room-photo-count]');
        const position = host.querySelector('[data-room-position]');
        const strip = host.querySelector('[data-room-strip]');
        const overview = host.querySelector('[data-rooms-overview]');
        const overviewText = host.querySelector('[data-rooms-overview-text]');
        const hint = host.querySelector('[data-calendar-hint]');
        const status = host.querySelector('[data-calendar-status]');
        const viewport = host.querySelector('[data-calendar-viewport]');
        const head = host.querySelector('[data-calendar-head]');
        const topSpacer = host.querySelector('[data-calendar-top]');
        const rows = host.querySelector('[data-calendar-rows]');
        const bottomSpacer = host.querySelector('[data-calendar-bottom]');
        const sentinel = host.querySelector('[data-calendar-sentinel]');
        const sentinelText = sentinel.querySelector('span');
        const selectionBar = host.querySelector('[data-calendar-selection]');
        const selectionLabel = host.querySelector('[data-selection-label]');
        const selectionTotal = host.querySelector('[data-selection-total]');

        const timeLabel = value => {
            let format = timeFormats.get(state.timeZone);
            if (!format) {
                format = new Intl.DateTimeFormat('vi-VN', { timeZone: state.timeZone, hour: '2-digit', minute: '2-digit', hour12: false });
                timeFormats.set(state.timeZone, format);
            }
            return format.format(new Date(value));
        };
        const groupRooms = () => groups.length > 1 ? rooms.filter(room => state.activeGroups.has(room.groupKey)) : rooms;
        // Single-room mode (phones, or only one room) shows one room at a time with the prev/next bar.
        const visibleRooms = () => {
            const list = groupRooms();
            if (state.multi) return list;
            return list.length ? [list[Math.min(state.roomIndex, list.length - 1)]] : [];
        };
        const roomById = id => rooms.find(room => String(room.id) === String(id));
        const daysOf = room => state.roomData.get(String(room?.id))?.days || [];
        const currentRoom = () => (state.selectedRoomId ? roomById(state.selectedRoomId) : null) || visibleRooms()[0];
        const visibleSlots = day => (day?.slots || []).filter(slot => Number(slot.rateType) !== 2);
        const slotCountOf = room => visibleSlots(daysOf(room)[0]).length;
        const fitMobileSlotWidth = () => {
            const perRoom = Math.max(1, ...visibleRooms().map(slotCountOf));
            const available = viewport.clientWidth - mobileDateColumnWidth;
            if (available <= 0) return 96;
            return Math.max(mobileMinColumnWidth, Math.floor(available / Math.min(mobileSlotsPerScreen, perRoom)));
        };
        const mobileColumnWidth = () => state.mobileSlotWidth || (state.mobileSlotWidth = fitMobileSlotWidth());
        const gridTemplate = count => !wideQuery.matches
            ? `${mobileDateColumnWidth}px repeat(${Math.max(1, count)}, minmax(${mobileColumnWidth()}px, 1fr))`
            : state.multi ? `${dateColumnWidth}px repeat(${Math.max(1, count)}, minmax(${multiColumnWidth}px, 1fr))`
            : `clamp(74px, 18%, 104px) repeat(${Math.max(1, count)}, minmax(0, 1fr))`;
        const gridMinWidth = count => !wideQuery.matches
            ? `${mobileDateColumnWidth + Math.max(1, count) * mobileColumnWidth()}px`
            : state.multi ? `${dateColumnWidth + Math.max(1, count) * multiColumnWidth}px` : '';
        const policyFor = room => state.policies.get(room?.siteSlug || '') || state.policies.get('') || defaultPolicy;

        const selectionKey = () => state.selected.map(x => slotKey(x.date, x.slot)).join(',');
        const chosenExtension = () => state.extension && state.extension.key === selectionKey() ? state.extension : null;
        function extensionChoices() {
            if (!state.selected.length || !window.DeLongStayExtension) return [];
            const room = currentRoom();
            if (!room || room.isBookingLocked) return [];
            return window.DeLongStayExtension.options(state.selected[0].slot, state.selected[state.selected.length - 1].slot, room.stayExtensionPrice);
        }

        function bookingUrl(room) {
            const url = new URL(room.bookingUrl, window.location.origin);
            const first = state.selected[0];
            url.searchParams.set('date', first.date);
            url.searchParams.set('room', room.code);
            url.searchParams.set('rate', first.slot.rateId);
            url.searchParams.set('slots', state.selected.map(x => `${x.date}:${x.slot.rateId}`).join(','));
            const timeWindow = selectedTimeWindow();
            if (timeWindow) {
                url.searchParams.set('effectiveCheckIn', timeWindow.startUtc);
                url.searchParams.set('effectiveCheckOut', timeWindow.endUtc);
                if (timeWindow.adjusted) url.searchParams.set('scheduleNote', 'Thời gian được điều chỉnh để dành 30 phút dọn phòng giữa hai lượt khách.');
            }
            const extension = timeWindow?.extension;
            if (extension) {
                url.searchParams.set('checkInAt', extension.checkInUtc);
                url.searchParams.set('checkOutAt', extension.checkOutUtc);
                url.searchParams.set('stayFee', String(extension.fee));
            }
            url.searchParams.set('embed', '1');
            return `${url.pathname}${url.search}`;
        }

        const slotKey = (date, slot) => `${date}:${slot.rateId}`;
        const isSelected = (date, slot) => state.selected.some(x => slotKey(x.date, x.slot) === slotKey(date, slot));
        // Consecutive-slot rule: the selection belongs to one room and only grows by the next slot in time order.
        function flatSlots() {
            return daysOf(currentRoom()).flatMap(day => visibleSlots(day).map(slot => ({ date: day.date, slot })));
        }
        function nextCandidate() {
            if (!state.selected.length) return null;
            const all = flatSlots();
            const last = state.selected[state.selected.length - 1];
            const index = all.findIndex(x => slotKey(x.date, x.slot) === slotKey(last.date, last.slot));
            return index >= 0 ? all[index + 1] || null : null;
        }
        function estimatedTotal() {
            const room = currentRoom();
            const roomDays = daysOf(room);
            const selected = state.selected.map(x => {
                const day = roomDays.find(day => day.date === x.date);
                const surchargePercent = Number(day?.surchargePercent || 0);
                const displayed = Number(x.slot.price || 0);
                const base = surchargePercent > 0 ? displayed / (1 + surchargePercent / 100) : displayed;
                return { ...x, day, base, surchargePercent, amount: displayed, rule: 'standard' };
            });
            // Branch option "giá theo số khung", same as SlotPackagePricingRules on the server.
            const packageFullDay = Number(selected[0]?.day?.effectiveFullDayPrice || 0);
            if (room?.slotPackagePricing && room?.fullDayPricingEnabled && selected.length >= 3 && packageFullDay > 0) {
                const daytimeBase = x => {
                    const slot = visibleSlots(x.day).find(s => Number(s.rateType) === 0);
                    return slot ? Number(slot.price || 0) / (1 + x.surchargePercent / 100) : x.base;
                };
                const fixed = room?.threeSlotDiscountAmount;
                const discount = room?.threeSlotDiscountEnabled === false ? 0
                    : fixed != null ? Number(fixed) : Math.round(packageFullDay * Number(room?.threeSlotDiscountPercent || 0) / 100);
                const total = selected.length === 3
                    ? Math.max(0, packageFullDay - discount)
                    : packageFullDay + selected.slice(4).reduce((sum, x) => sum + daytimeBase(x), 0);
                const list = selected.reduce((sum, x) => sum + x.base, 0);
                const amount = selected.reduce((sum, x) => sum + (list > 0 ? total * x.base / list : total / selected.length) * (1 + x.surchargePercent / 100), 0);
                return Math.round(amount) + Number(chosenExtension()?.fee || 0);
            }
            // Branch option: "cả ngày" = every daytime slot (rateType 0); an overnight slot with them keeps its price.
            const inFullDay = slot => !room?.fullDayDaytimeOnly || Number(slot.rateType) === 0;
            const slotsPerDay = visibleSlots(roomDays[0]).filter(inFullDay).length;
            if (room?.fullDayPricingEnabled && slotsPerDay > 0) {
                const dates = [...new Set(selected.map(x => x.date))];
                dates.forEach(date => {
                    const group = selected.filter(x => x.date === date && inFullDay(x.slot));
                    if (group.length !== slotsPerDay || (!room?.fullDayDaytimeOnly && selected.filter(x => x.date === date).length !== slotsPerDay)) return;
                    const fullDayBase = Number(group[0].day?.effectiveFullDayPrice || 0);
                    if (fullDayBase <= 0) return;
                    const total = fullDayBase * (1 + Number(group[0].surchargePercent || 0) / 100);
                    const list = group.reduce((sum, x) => sum + x.base, 0);
                    group.forEach(x => { x.amount = list > 0 ? total * x.base / list : total / group.length; x.rule = 'full-day'; });
                });
            }
            [...new Set(selected.map(x => x.date))].forEach(date => {
                const group = selected.filter(x => x.date === date && x.rule === 'standard');
                const count = Number(room?.threeSlotCount || 3);
                const discount = Number(room?.threeSlotDiscountPercent || 0);
                if (room?.threeSlotDiscountEnabled === false || group.length !== count || group[0].day?.allowThreeSlotCombo === false) return;
                // Same as the server: a fixed amount comes off the combo total, otherwise a percentage; surcharge applies after.
                const list = group.reduce((sum, x) => sum + x.base, 0);
                const fixed = room?.threeSlotDiscountAmount;
                const factor = fixed == null ? (100 - discount) / 100 : (list > 0 ? Math.max(0, list - Number(fixed)) / list : 0);
                group.forEach(x => { x.amount = x.base * factor * (1 + x.surchargePercent / 100); x.rule = `combo-${count}`; });
            });
            return Math.round(selected.reduce((sum, x) => sum + x.amount, 0)) + Number(chosenExtension()?.fee || 0);
        }
        function selectedTimeWindow() {
            if (!state.selected.length) return null;
            const first = state.selected[0].slot;
            const last = state.selected[state.selected.length - 1].slot;
            const extension = chosenExtension();
            const startUtc = extension?.checkInUtc || first.bookableStartUtc || first.startUtc;
            const endUtc = extension?.checkOutUtc || last.bookableEndUtc || last.endUtc;
            return {
                startUtc,
                endUtc,
                adjusted: !extension && (startUtc !== first.startUtc || endUtc !== last.endUtc),
                extension,
                text: `Nhận ${timeLabel(startUtc)} · Trả ${timeLabel(endUtc)}`
            };
        }
        function selectionSummary() {
            const first = state.selected[0];
            const last = state.selected[state.selected.length - 1];
            const window = selectedTimeWindow();
            const flexible = chosenExtension() ? ' · giờ linh động' : extensionChoices().length ? ' · nhận sớm/trả muộn được' : '';
            return `${state.selected.length} khung · ${dateLabel(first.date)}${last.date !== first.date ? ` → ${dateLabel(last.date)}` : ''}${window ? ` · ${window.text}` : ''}${flexible}`;
        }
        function updateSelectionBar() {
            if (!state.selected.length) state.selectedRoomId = null;
            selectionBar.hidden = currentRoom()?.isBookingLocked || state.selected.length === 0;
            hint.hidden = !state.multi || state.selected.length > 0;
            if (currentRoom()?.isBookingLocked || !state.selected.length) { bookingModal.prewarm(null); return; }
            const window = selectedTimeWindow();
            const room = currentRoom();
            selectionLabel.textContent = `${state.multi && room ? `${room.name} · ` : ''}${selectionSummary()}`;
            selectionTotal.textContent = money(estimatedTotal());
            selectionBar.classList.toggle('is-adjusted', window?.adjusted === true);
            bookingModal.prewarm(bookingUrl(room));
        }
        function beginSelection(day) {
            const room = roomById(day.roomId);
            state.selectedRoomId = String(day.roomId);
            state.policy = policyFor(room);
        }
        function rejectOtherRoom(day) {
            if (!state.selected.length || String(day.roomId) === String(state.selectedRoomId)) return false;
            const room = currentRoom();
            status.textContent = `Bạn đang chọn khung của phòng ${room?.name || ''}. Mỗi lần đặt chỉ chọn các khung liền nhau của một phòng; bấm Xóa để chọn phòng khác.`;
            status.className = 'public-v2-status show';
            return true;
        }
        function selectSlot(day, slot, trigger) {
            if (roomById(day.roomId)?.isBookingLocked) return;
            if (rejectOtherRoom(day)) return;
            if (Number(day.bookingMode) === 1) {
                const daySlots = visibleSlots(day);
                if (daySlots.some(item => item.state !== 'available')) {
                    status.textContent = 'Ngày này chỉ nhận combo cả ngày nhưng hiện không còn đủ tất cả khung giờ.';
                    status.className = 'public-v2-status show error';
                    return;
                }
                const selectedForDay = state.selected.filter(x => x.date === day.date);
                if (selectedForDay.length === daySlots.length && state.selected.slice(-daySlots.length).every(x => x.date === day.date)) {
                    state.selected.splice(-daySlots.length, daySlots.length);
                } else {
                    const firstSlot = daySlots[0];
                    const next = nextCandidate();
                    if (state.selected.length && (!next || slotKey(next.date, next.slot) !== slotKey(day.date, firstSlot))) return;
                    const firstDate = parseDate(state.selected[0]?.date || day.date);
                    const daySpan = Math.round((parseDate(day.date) - firstDate) / 86400000) + 1;
                    if (daySpan > Number(state.policy.publicMaxConsecutiveSlotDays || 3)) return;
                    if (!state.selected.length) beginSelection(day);
                    daySlots.forEach(item => state.selected.push({ date: day.date, slot: item }));
                }
                status.className = 'public-v2-status';
                updateSelectionBar();
                refreshRows();
                return;
            }
            const existing = state.selected.findIndex(x => slotKey(x.date, x.slot) === slotKey(day.date, slot));
            if (existing >= 0 && existing === state.selected.length - 1) state.selected.pop();
            else if (state.selected.length === 0) { beginSelection(day); state.selected.push({ date: day.date, slot }); }
            else {
                const next = nextCandidate();
                if (!next || slotKey(next.date, next.slot) !== slotKey(day.date, slot)) return;
                const previousSlot = state.selected[state.selected.length - 1].slot;
                if ((previousSlot.bookableEndUtc || previousSlot.endUtc) !== previousSlot.endUtc ||
                    (slot.bookableStartUtc || slot.startUtc) !== slot.startUtc) {
                    status.textContent = 'Hai khung này không còn liền nhau sau khi dành thời gian dọn phòng. Vui lòng chỉ chọn khoảng thời gian đang hiển thị hoặc đổi khung khác.';
                    status.className = 'public-v2-status show error';
                    return;
                }
                const firstDate = parseDate(state.selected[0].date);
                const currentDate = parseDate(day.date);
                const daySpan = Math.round((currentDate - firstDate) / 86400000) + 1;
                if (daySpan > Number(state.policy.publicMaxConsecutiveSlotDays || 3)) {
                    status.textContent = `Chỉ được chọn tối đa ${Number(state.policy.publicMaxConsecutiveSlotDays || 3)} ngày liên tiếp.`;
                    status.className = 'public-v2-status show error';
                    return;
                }
                state.selected.push({ date: day.date, slot });
            }
            const selected = isSelected(day.date, slot);
            trigger?.classList.toggle('is-selected', selected);
            trigger?.setAttribute('aria-pressed', String(selected));
            status.className = 'public-v2-status';
            updateSelectionBar();
            refreshRows();
        }

        // Header: [branch row] / [room row] / slot row. One CSS grid; the date cell spans every header row.
        function columnCount() {
            return visibleRooms().reduce((sum, room) => sum + slotCountOf(room), 0);
        }
        function renderHeader() {
            state.mobileSlotWidth = 0;
            const list = visibleRooms().filter(room => slotCountOf(room) > 0);
            const count = columnCount();
            const showRooms = state.multi;
            const showBranches = state.multi && new Set(list.map(room => room.groupKey)).size > 1;
            const headerRows = 1 + (showRooms ? 1 : 0) + (showBranches ? 1 : 0);
            head.style.gridTemplateColumns = gridTemplate(count);
            head.style.minWidth = gridMinWidth(count);
            head.classList.toggle('is-multi', showRooms);
            head.replaceChildren();
            const dateCell = element('strong', 'public-v2-date-column', 'Ngày');
            dateCell.style.gridRow = `1 / span ${headerRows}`;
            head.appendChild(dateCell);
            let column = 2;
            if (showBranches) {
                groups.forEach(group => {
                    const span = list.filter(room => room.groupKey === group.key).reduce((sum, room) => sum + slotCountOf(room), 0);
                    if (!span) return;
                    const cell = element('div', 'public-v2-head-branch');
                    cell.style.gridRow = '1';
                    cell.style.gridColumn = `${column} / span ${span}`;
                    cell.appendChild(element('strong', null, group.name));
                    head.appendChild(cell);
                    column += span;
                });
            }
            column = 2;
            if (showRooms) {
                list.forEach(room => {
                    const span = slotCountOf(room);
                    const cell = element('div', 'public-v2-head-room');
                    cell.dataset.roomId = String(room.id);
                    if (roomPhotoCount(room) > 0) {
                        cell.classList.add('has-photos');
                        cell.setAttribute('role', 'button');
                        cell.setAttribute('tabindex', '0');
                        cell.setAttribute('aria-label', `Xem ${roomPhotoCount(room)} ảnh ${room.name} · ${room.propertyName || ''}`);
                    }
                    cell.style.gridRow = String(showBranches ? 2 : 1);
                    cell.style.gridColumn = `${column} / span ${span}`;
                    const coverUrl = room.coverImageUrl?.trim();
                    if (coverUrl) {
                        const frame = element('i', 'public-v2-head-photo');
                        const image = element('img');
                        image.src = headThumbUrl(coverUrl);
                        if (image.src !== new URL(coverUrl, location.href).href) image.addEventListener('error', () => { image.src = coverUrl; }, { once: true });
                        image.alt = '';
                        image.loading = 'lazy';
                        image.decoding = 'async';
                        frame.appendChild(image);
                        if (roomPhotoCount(room) > 1) frame.appendChild(element('em', null, String(roomPhotoCount(room))));
                        cell.appendChild(frame);
                    }
                    const label = element('span');
                    // Name and "từ …đ" share one line; the price wraps under the name only when the column is too narrow.
                    const title = element('div', 'public-v2-head-title');
                    title.appendChild(element('strong', null, room.name));
                    if (!room.isBookingLocked && Number(room.fromPrice) > 0) title.appendChild(element('b', 'public-v2-head-price', `từ ${money(room.fromPrice)}`));
                    label.appendChild(title);
                    if (room.isBookingLocked) label.appendChild(element('small', null, 'Tạm ngừng nhận đặt phòng'));
                    const note = String(room.note || '').trim();
                    if (note) {
                        const noteEl = element('small', 'public-v2-head-note', note);
                        noteEl.title = note;
                        label.appendChild(noteEl);
                    }
                    cell.appendChild(label);
                    head.appendChild(cell);
                    column += span;
                });
            }
            column = 2;
            list.forEach(room => {
                visibleSlots(daysOf(room)[0]).forEach((slot, index) => {
                    const cell = document.createElement('div');
                    cell.className = 'public-v2-head-slot';
                    cell.style.gridRow = String(headerRows);
                    cell.style.gridColumn = String(column);
                    if (index === 0 && showRooms) cell.classList.add('is-room-start');
                    cell.innerHTML = `<strong>${timeLabel(slot.startUtc)}–${timeLabel(slot.endUtc)}</strong><small></small>`;
                    cell.querySelector('small').textContent = slot.rateName;
                    head.appendChild(cell);
                    column += 1;
                });
            });
        }

        function renderSlotButton(day, slot, next) {
            const button = document.createElement('button');
            button.type = 'button';
            const room = roomById(day.roomId);
            button.className = `public-v2-slot-bar state-${room?.isBookingLocked ? 'locked' : slot.state}`;
            const selected = isSelected(day.date, slot);
            const eligible = state.selected.length === 0 || selected || (next && slotKey(next.date, next.slot) === slotKey(day.date, slot));
            if (selected) button.classList.add('is-selected');
            if (slot.state === 'available' && !eligible) button.classList.add('is-ineligible');
            if (next && slotKey(next.date, next.slot) === slotKey(day.date, slot)) button.classList.add('is-next');
            const canBook = !room?.isBookingLocked && !!slot.bookableStartUtc && !!slot.bookableEndUtc;
            const adjustedTime = canBook && (slot.bookableStartUtc !== slot.startUtc || slot.bookableEndUtc !== slot.endUtc)
                ? `Nhận ${timeLabel(slot.bookableStartUtc)} · Trả ${timeLabel(slot.bookableEndUtc)}`
                : '';
            const selectedIndex = state.selected.findIndex(item => slotKey(item.date, item.slot) === slotKey(day.date, slot));
            const isFirstSelected = selectedIndex === 0;
            const isLastSelected = selectedIndex === state.selected.length - 1;
            const selectedLabels = [];
            const extension = selected ? chosenExtension() : null;
            if (selected && canBook) {
                if (isFirstSelected) selectedLabels.push(`Nhận ${timeLabel(extension?.checkInUtc || slot.bookableStartUtc)}`);
                if (isLastSelected) selectedLabels.push(`Trả ${timeLabel(extension?.checkOutUtc || slot.bookableEndUtc)}`);
                if (!selectedLabels.length) selectedLabels.push('Ở tiếp');
            }
            const selectedTime = selectedLabels.join(' · ');
            const hasRoomBlock = (slot.occupied || []).some(x => x.kind === 'locked');
            if ((hasRoomBlock && !canBook) || slot.state === 'ended') button.classList.add('state-locked');
            const stateText = room?.isBookingLocked ? 'Tạm ngừng nhận đặt phòng' : slot.state === 'ended' ? 'Đã qua giờ' : selectedTime || (slot.state === 'available' ? (Number(day.bookingMode) === 1 ? 'Chọn cả ngày' : 'Còn trống') : slot.state === 'partial' && canBook ? adjustedTime : hasRoomBlock ? 'Tạm khóa' : 'Đã có khách');
            // An empty slot whose previous guest leaves early (or whose next guest arrives late) shows "In 14:00" / "Out 16:00".
            const stayHint = !selected && !state.selected.length && canBook && slot.state === 'available' &&
                room?.stayExtensionPrice !== null && room?.stayExtensionPrice !== undefined && (slot.earlyCheckInUtc || slot.lateCheckOutUtc)
                ? [slot.earlyCheckInUtc ? `In ${timeLabel(slot.earlyCheckInUtc)}` : '', slot.lateCheckOutUtc ? `Out ${timeLabel(slot.lateCheckOutUtc)}` : ''].filter(Boolean)
                : null;
            const selectedSchedule = selected && canBook
                ? `<span class="public-v2-selected-schedule">${selectedLabels.map(label => `<b>${label}</b>`).join('')}</span>`
                : stayHint
                ? `<span class="public-v2-stay-hint"><b>${stayHint.join(' · ')}</b><small>${slot.earlyCheckInUtc && slot.lateCheckOutUtc ? 'nhận sớm, trả muộn được' : slot.earlyCheckInUtc ? 'nhận sớm được' : 'trả muộn được'}</small></span>`
                : `<span>${!canBook && (hasRoomBlock || room?.isBookingLocked) ? '' : stateText}</span>`;
            button.innerHTML = selectedSchedule;
            if (stayHint) button.classList.add('has-stay-hint');
            const roomName = state.multi ? `${roomById(day.roomId)?.name || ''}, ` : '';
            button.title = `${roomName}${stateText}`;
            button.setAttribute('aria-label', `${roomName}${dateLabel(day.date)}, ${slot.rateName}, ${stateText}${stayHint ? `, ${slot.earlyCheckInUtc ? `nhận sớm từ ${timeLabel(slot.earlyCheckInUtc)}` : ''}${slot.earlyCheckInUtc && slot.lateCheckOutUtc ? ', ' : ''}${slot.lateCheckOutUtc ? `trả muộn đến ${timeLabel(slot.lateCheckOutUtc)}` : ''}` : ''}`);
            button.setAttribute('aria-pressed', String(selected));
            if (canBook) {
                button.addEventListener('click', () => selectSlot(day, slot, button));
            } else button.disabled = true;
            return button;
        }

        function renderVirtualRows() {
            state.renderQueued = false;
            if (!state.dates.length) return;
            if (!wideQuery.matches && state.mobileSlotWidth && fitMobileSlotWidth() !== state.mobileSlotWidth) {
                // Phone rotated or viewport resized: rebuild header and rows at the new column width.
                renderHeader();
                state.renderVersion++;
            }
            const first = Math.max(0, Math.floor(viewport.scrollTop / rowHeight) - overscan);
            const visibleCount = Math.ceil(viewport.clientHeight / rowHeight) + (overscan * 2);
            const last = Math.min(state.dates.length, first + visibleCount);
            // Scrolling inside the same window of rows does not rebuild hundreds of buttons.
            const rangeKey = `${first}:${last}:${state.dates.length}:${state.renderVersion}`;
            if (rangeKey === state.renderedRange) return;
            state.renderedRange = rangeKey;
            const list = visibleRooms().filter(room => slotCountOf(room) > 0);
            const slotCount = columnCount();
            const next = nextCandidate();
            topSpacer.style.height = `${first * rowHeight}px`;
            bottomSpacer.style.height = `${Math.max(0, state.dates.length - last) * rowHeight}px`;
            // Rows are cached per date until data/selection changes, so scrolling only builds the rows that come into view.
            if (state.rowCacheVersion !== state.renderVersion) { state.rowCache = new Map(); state.rowCacheVersion = state.renderVersion; }
            const fragment = document.createDocumentFragment();
            state.dates.slice(first, last).forEach(date => {
                const cached = state.rowCache.get(date);
                if (cached) { fragment.appendChild(cached); return; }
                const row = document.createElement('div');
                row.className = `public-v2-grid-row${date === today ? ' is-today' : ''}${isWeekend(date) ? ' is-weekend' : ''}`;
                row.style.gridTemplateColumns = gridTemplate(slotCount);
                row.style.minWidth = gridMinWidth(slotCount);
                const dateCell = document.createElement('div');
                dateCell.className = 'public-v2-date-column';
                dateCell.innerHTML = `<strong>${dateLabel(date)}</strong>${date === today ? '<small>Hôm nay</small>' : date < today ? '<small>Hôm qua</small>' : ''}`;
                row.appendChild(dateCell);

                list.forEach(room => {
                    const day = state.roomData.get(String(room.id))?.byDate.get(date);
                    const template = slotCountOf(room);
                    const slots = day ? visibleSlots(day) : [];
                    for (let index = 0; index < template; index += 1) {
                        const slot = slots[index];
                        const cell = slot ? renderSlotButton(day, slot, next) : element('span', 'public-v2-slot-empty');
                        if (!state.multi) { row.appendChild(cell); continue; }
                        // Multi-room grid: wrap each slot so room boundaries can be drawn on the cell, not the button.
                        const wrapper = element('div', `public-v2-slot-cell${index === 0 ? ' is-room-start' : ''}`);
                        wrapper.appendChild(cell);
                        row.appendChild(wrapper);
                    }
                });
                state.rowCache.set(date, row);
                fragment.appendChild(row);
            });
            rows.replaceChildren(fragment);
        }

        function refreshRows() {
            state.renderVersion += 1;
            queueRender();
        }

        function queueRender() {
            if (state.renderQueued) return;
            state.renderQueued = true;
            window.requestAnimationFrame(renderVirtualRows);
        }

        function isNearLoadedEnd() {
            return viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - (rowHeight * 5);
        }

        function beginScrollGesture(forceNew = false) {
            const now = window.performance.now();
            const isNewGesture = forceNew || now - state.lastScrollInputAt > scrollGestureGapMs;
            if (isNewGesture) {
                state.batchRequestedInGesture = false;
                sentinel.classList.remove('ready');
                if (isNearLoadedEnd() && !state.loading) window.requestAnimationFrame(handleViewportScroll);
            }
            state.lastScrollInputAt = now;
        }

        function handleViewportScroll() {
            queueRender();
            if (!isNearLoadedEnd()) {
                if (!state.loading) sentinel.classList.remove('ready');
                return;
            }
            if (state.loading) return;
            if (state.batchRequestedInGesture) {
                sentinelText.textContent = 'Vuốt thêm để tải tiếp';
                sentinel.classList.add('ready');
                return;
            }
            state.batchRequestedInGesture = true;
            void loadNextBatch();
        }

        // Every request is aborted when the room/branch selection changes and times out after 20s,
        // so a slow server can never leave the calendar (or the page) stuck.
        async function getJson(url, signal) {
            const timeout = new AbortController();
            const timer = window.setTimeout(() => timeout.abort(), requestTimeoutMs);
            const abortOnReset = () => timeout.abort();
            signal?.addEventListener('abort', abortOnReset, { once: true });
            try {
                const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: timeout.signal });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return await response.json();
            } finally {
                window.clearTimeout(timer);
                signal?.removeEventListener('abort', abortOnReset);
            }
        }

        async function fetchRoomBatch(room, from, signal) {
            const query = new URLSearchParams({ roomId: room.id, from, days: String(batchSize) });
            if (room.siteSlug) query.set('siteSlug', room.siteSlug);
            return getJson(`/api/public/room-availability?${query}`, signal);
        }

        // Several rooms: one request per property (rooms-availability), properties loaded one after another.
        async function fetchManyRooms(list, from, signal, days = batchSize) {
            const bySite = new Map();
            list.forEach(room => {
                const key = room.siteSlug || '';
                if (!bySite.has(key)) bySite.set(key, []);
                bySite.get(key).push(room);
            });
            const results = [];
            for (const [siteSlug, siteRooms] of bySite) {
                for (let index = 0; index < siteRooms.length; index += maxRoomsPerRequest) {
                    const chunk = siteRooms.slice(index, index + maxRoomsPerRequest);
                    const query = new URLSearchParams({ roomIds: chunk.map(room => room.id).join(','), from, days: String(days) });
                    if (siteSlug) query.set('siteSlug', siteSlug);
                    let rows = [];
                    try { rows = (await getJson(`/api/public/rooms-availability?${query}`, signal))?.rooms || []; }
                    catch (error) { if (signal?.aborted) throw error; rows = null; }
                    chunk.forEach(room => {
                        const data = rows ? rows.find(row => String(row.roomId) === String(room.id)) || { calendar: [] } : null;
                        results.push({ room, data });
                    });
                }
            }
            return results;
        }

        // Loads the next batch of days for every visible room, then extends the rows.
        async function loadNextBatch() {
            const list = visibleRooms();
            if (!list.length || state.loading) return;
            const version = state.requestVersion;
            const signal = state.abort?.signal;
            const loadingStartedAt = window.performance.now();
            const from = state.nextFrom;
            state.loading = true;
            sentinelText.textContent = 'Đang tải thêm ngày…';
            sentinel.classList.remove('ready');
            sentinel.classList.add('show');
            try {
                const results = list.length > 1
                    ? await fetchManyRooms(list, from, signal)
                    : [await fetchRoomBatch(list[0], from, signal).then(data => ({ room: list[0], data })).catch(error => { if (signal?.aborted) throw error; return { room: list[0], data: null }; })];
                if (version !== state.requestVersion) return;
                let lastDate = null;
                let failed = 0;
                results.forEach(({ room, data }) => {
                    const entry = state.roomData.get(String(room.id)) || { days: [], byDate: new Map(), failed: false };
                    if (!data) { entry.failed = true; failed += 1; state.roomData.set(String(room.id), entry); return; }
                    room.isBookingLocked = data.isBookingLocked === true;
                    room.bookingScheduleUpdatedAtUtc = data.bookingScheduleUpdatedAtUtc ?? null;
                    if (room.isBookingLocked && String(state.selectedRoomId) === String(room.id)) {
                        state.selected = [];
                        updateSelectionBar();
                    }
                    room.fullDayPricingEnabled = data.fullDayPricingEnabled === true;
                    room.fullDayPrice = data.fullDayPrice;
                    room.threeSlotDiscountEnabled = data.threeSlotDiscountEnabled === true;
                    room.threeSlotCount = data.threeSlotCount;
                    room.threeSlotDiscountPercent = data.threeSlotDiscountPercent;
                    room.threeSlotDiscountAmount = data.threeSlotDiscountAmount ?? null;
                    room.fullDayDaytimeOnly = data.fullDayDaytimeOnly === true;
                    room.slotPackagePricing = data.slotPackagePricing === true;
                    room.stayExtensionPrice = data.stayExtensionPricePerHalfHour ?? null;
                    state.timeZone = data.timeZoneId || state.timeZone;
                    const calendar = Array.isArray(data.calendar) ? data.calendar : [];
                    calendar.forEach(day => { day.roomId = room.id; entry.byDate.set(day.date, day); });
                    entry.days.push(...calendar);
                    entry.failed = false;
                    state.roomData.set(String(room.id), entry);
                    if (calendar.length) {
                        const end = calendar[calendar.length - 1].date;
                        if (!lastDate || end > lastDate) lastDate = end;
                    }
                });
                renderRoombar();
                if (!lastDate) {
                    status.textContent = failed
                        ? 'Chưa thể tải thêm lịch phòng. Kéo lại để thử lần nữa.'
                        : (list.length > 1 ? 'Các phòng đang chọn chưa có khung giờ đang hoạt động.' : 'Phòng này chưa có khung giờ đang hoạt động.');
                    status.className = `public-v2-status show${failed ? ' error' : ''}`;
                    return;
                }
                const firstLoad = !state.dates.length;
                for (let date = from; date <= lastDate; date = addDays(date, 1)) state.dates.push(date);
                state.nextFrom = addDays(lastDate, 1);
                status.className = failed ? 'public-v2-status show error' : 'public-v2-status';
                if (failed) status.textContent = 'Một vài phòng chưa tải được lịch. Kéo lại để thử lần nữa.';
                if (firstLoad) renderHeader();
                refreshRows();
            } catch {
                if (version !== state.requestVersion) return;
                status.textContent = 'Chưa thể tải thêm lịch phòng. Kéo lại để thử lần nữa.';
                status.className = 'public-v2-status show error';
            } finally {
                const remainingIndicatorTime = 350 - (window.performance.now() - loadingStartedAt);
                if (remainingIndicatorTime > 0) {
                    await new Promise(resolve => window.setTimeout(resolve, remainingIndicatorTime));
                }
                if (version === state.requestVersion) {
                    state.loading = false;
                    sentinel.classList.remove('show');
                    if (isNearLoadedEnd() && state.batchRequestedInGesture) {
                        sentinelText.textContent = 'Vuốt thêm để tải tiếp';
                        sentinel.classList.add('ready');
                    }
                    section.classList.remove('loading');
                }
            }
        }

        let admissionSource = null;
        let admissionRefreshing = false;
        async function refreshAdmission() {
            const list = visibleRooms();
            if (!list.length || document.hidden || admissionRefreshing) return;
            admissionRefreshing = true;
            const version = state.requestVersion;
            try {
                const results = await fetchManyRooms(list, calendarStart, state.abort?.signal, 1);
                if (version !== state.requestVersion) return;
                let changed = false;
                results.forEach(({ room, data }) => {
                    if (!data) return;
                    const locked = data.isBookingLocked === true;
                    if (room.isBookingLocked !== locked) { room.isBookingLocked = locked; changed = true; }
                    const scheduleVersion = data.bookingScheduleUpdatedAtUtc ?? null;
                    if ((room.bookingScheduleUpdatedAtUtc ?? null) !== scheduleVersion) {
                        room.bookingScheduleUpdatedAtUtc = scheduleVersion;
                        changed = true;
                    }
                });
                if (changed) resetRoom();
            } catch { /* Booking creation still checks admission on the server. */ }
            finally { admissionRefreshing = false; }
        }
        function startAdmissionStream(room) {
            admissionSource?.close();
            admissionSource = null;
            if (!room || !('EventSource' in window)) return;
            const query = new URLSearchParams({ roomId: room.id });
            if (room.siteSlug) query.set('siteSlug', room.siteSlug);
            admissionSource = new EventSource(`/api/public/room-availability/stream?${query}`);
            admissionSource.addEventListener('availability', refreshAdmission);
            admissionSource.addEventListener('open', refreshAdmission);
        }
        const admissionPoll = setInterval(refreshAdmission, 15000);
        window.addEventListener('focus', refreshAdmission);
        window.addEventListener('pagehide', () => { admissionSource?.close(); clearInterval(admissionPoll); });

        // Phones (one room at a time): a card for the current room + a swipeable strip of every room,
        // so guests see each room's photo and jump straight to it instead of tapping ‹ › fifteen times.
        // Wide screens (all rooms as columns): a slim bar that opens the room list with photos.
        let stripKey = '';
        function roomMeta(room) {
            if (!room) return '';
            if (room.isBookingLocked) return 'Tạm ngừng nhận đặt phòng';
            return [groups.length > 1 ? room.propertyName : '', Number(room.fromPrice) > 0 ? `từ ${money(room.fromPrice)}` : room.code].filter(Boolean).join(' · ');
        }
        function renderStrip(list) {
            const key = list.map(room => room.id).join(',');
            if (key === stripKey) return;
            stripKey = key;
            strip.replaceChildren();
            const all = element('button', 'public-v2-roomchip is-all');
            all.type = 'button';
            all.dataset.roomAllOpen = '';
            all.setAttribute('aria-label', `Xem tất cả ${list.length} phòng kèm ảnh`);
            all.appendChild(element('i', 'public-v2-roomchip-grid'));
            all.appendChild(element('span', null, `Tất cả ${list.length}`));
            strip.appendChild(all);
            const multiBranch = new Set(list.map(room => room.groupKey)).size > 1;
            let lastGroup = null;
            list.forEach((room, index) => {
                if (multiBranch && room.groupKey !== lastGroup) {
                    lastGroup = room.groupKey;
                    strip.appendChild(element('span', 'public-v2-roomchip-branch', room.propertyName || 'Cơ sở'));
                }
                const chip = element('button', 'public-v2-roomchip');
                chip.type = 'button';
                chip.dataset.roomIndex = String(index);
                const thumb = roomThumb(room);
                const frame = element('i', thumb ? 'public-v2-roomchip-photo' : 'public-v2-roomchip-photo is-empty');
                if (thumb) {
                    const image = element('img');
                    image.alt = '';
                    image.loading = 'lazy';
                    image.decoding = 'async';
                    image.src = thumb;
                    frame.appendChild(image);
                }
                chip.appendChild(frame);
                chip.appendChild(element('span', null, room.name));
                if (room.isBookingLocked) chip.classList.add('is-locked');
                strip.appendChild(chip);
            });
        }
        function scrollChipIntoView(chip) {
            if (!chip.isConnected || !strip.clientWidth) return;
            // Centre the current room in the part of the strip not covered by the sticky "Tất cả" chip,
            // keeping its branch label in view too when both fit.
            const covered = (strip.querySelector('[data-room-all-open]')?.offsetWidth || 0) + 18;
            const available = strip.clientWidth - covered;
            const prev = chip.previousElementSibling;
            const label = prev?.classList.contains('public-v2-roomchip-branch') && chip.offsetLeft + chip.offsetWidth - prev.offsetLeft <= available ? prev : chip;
            const width = chip.offsetLeft + chip.offsetWidth - label.offsetLeft;
            strip.scrollTo({ left: Math.max(0, label.offsetLeft - covered - (available - width) / 2), behavior: 'auto' });
        }
        function renderRoombar() {
            const list = groupRooms();
            roombar.hidden = state.multi || !list.length;
            overview.hidden = !state.multi || list.length < 2;
            if (state.multi) {
                const branchCount = new Set(list.map(room => room.groupKey)).size;
                overviewText.textContent = `${list.length} phòng${branchCount > 1 ? ` · ${branchCount} cơ sở` : ''}`;
                return;
            }
            const index = Math.min(state.roomIndex, list.length - 1);
            const room = list[index];
            name.textContent = room?.name || '—';
            meta.textContent = roomMeta(room);
            position.textContent = list.length > 1 ? `PHÒNG ${index + 1}/${list.length}` : 'PHÒNG';
            const coverUrl = room?.coverImageUrl?.trim();
            const count = roomPhotoCount(room);
            cover.hidden = !coverUrl;
            if (coverUrl) cover.src = headThumbUrl(coverUrl);
            else cover.removeAttribute('src');
            coverButton.classList.toggle('is-empty', !coverUrl);
            coverButton.disabled = !count;
            coverButton.setAttribute('aria-label', count ? `Xem ${count} ảnh ${room.name}` : `${room?.name || 'Phòng'} chưa có ảnh`);
            coverCount.hidden = count < 1;
            coverCount.textContent = String(count);
            const single = list.length < 2;
            host.querySelector('[data-room-prev]').disabled = single;
            host.querySelector('[data-room-next]').disabled = single;
            strip.hidden = single;
            if (single) return;
            renderStrip(list);
            strip.querySelectorAll('[data-room-index]').forEach(chip => {
                const active = Number(chip.dataset.roomIndex) === index;
                chip.classList.toggle('is-active', active);
                chip.setAttribute('aria-pressed', String(active));
                chip.setAttribute('aria-label', active && roomPhotoCount(list[index]) ? `${list[index].name}, đang xem. Bấm lần nữa để xem ảnh` : list[Number(chip.dataset.roomIndex)].name);
                if (active) requestAnimationFrame(() => scrollChipIntoView(chip));
            });
        }
        function selectRoom(index) {
            const list = groupRooms();
            if (!list.length || state.multi || index === state.roomIndex) return;
            state.roomIndex = Math.max(0, Math.min(list.length - 1, index));
            resetRoom();
        }
        function showColumn(room) {
            const cell = head.querySelector(`.public-v2-head-room[data-room-id="${CSS.escape(String(room.id))}"]`);
            if (!cell) return;
            const dateWidth = head.querySelector('.public-v2-date-column')?.offsetWidth || 0;
            viewport.scrollTo({ left: Math.max(0, cell.offsetLeft - dateWidth - 8), behavior: 'smooth' });
            cell.classList.remove('is-flash');
            void cell.offsetWidth;
            cell.classList.add('is-flash');
        }
        function openRoomAlbum(room, trigger) {
            if (!room) return;
            const list = groupRooms();
            const index = list.indexOf(room);
            const isCurrent = !state.multi && index === Math.min(state.roomIndex, list.length - 1);
            photoSheet().then(sheet => sheet.open(roomAlbum(room), trigger, {
                title: room.name,
                subtitle: [room.propertyName, room.code].filter(Boolean).join(' · '),
                onChoose: isCurrent ? null : () => (state.multi ? showColumn(room) : selectRoom(index)),
                chooseLabel: state.multi ? 'Xem lịch phòng này' : 'Chọn phòng này',
                chooseDisabled: room.isBookingLocked ? 'Phòng đang tạm ngừng nhận đặt' : ''
            })).catch(() => {});
        }
        function openRoomList(trigger) {
            const list = groupRooms();
            const current = state.multi ? null : list[Math.min(state.roomIndex, list.length - 1)];
            const sheetGroups = groups.map(group => ({
                name: group.name,
                rooms: list.filter(room => room.groupKey === group.key).map(room => ({
                    id: room.id,
                    name: room.name,
                    code: room.code,
                    meta: [room.code, Number(room.fromPrice) > 0 ? `từ ${money(room.fromPrice)}` : ''].filter(Boolean).join(' · '),
                    note: room.isBookingLocked ? 'Tạm ngừng nhận đặt phòng' : String(room.note || '').trim(),
                    thumbUrl: roomThumb(room),
                    imageCount: roomPhotoCount(room),
                    photos: roomAlbum(room),
                    room
                }))
            })).filter(group => group.rooms.length);
            photoSheet().then(sheet => sheet.list({
                title: state.multi ? 'Các phòng' : 'Chọn phòng',
                subtitle: sheetGroups.length > 1 ? `${list.length} phòng · ${sheetGroups.length} cơ sở` : `${list.length} phòng`,
                groups: sheetGroups,
                selectedId: current?.id,
                chooseLabel: state.multi ? 'Xem lịch phòng này' : 'Chọn phòng này',
                onSelect: item => (state.multi ? showColumn(item.room) : selectRoom(list.indexOf(item.room)))
            }, trigger)).catch(() => {});
        }

        // Bottom sheet: on-slot, early check-in (on-time or early checkout) and late checkout choices.
        let staySheet = null;
        function openStaySheet(room, choices, returnFocus) {
            if (!staySheet) {
                const shade = document.createElement('div');
                shade.className = 'public-stay-sheet-shade';
                shade.hidden = true;
                shade.innerHTML = '<section class="public-stay-sheet" role="dialog" aria-modal="true" aria-labelledby="public-stay-sheet-title"><span class="public-stay-sheet-grip" aria-hidden="true"></span><header><div><h2 id="public-stay-sheet-title">Chọn giờ nhận và trả phòng</h2><p data-stay-intro></p></div><button type="button" data-stay-close aria-label="Đóng">×</button></header><div class="public-stay-options" data-stay-options role="radiogroup" aria-labelledby="public-stay-sheet-title"></div><footer><div class="public-stay-footer-info"><small data-stay-summary></small><span class="public-stay-footer-times"><span><em>NHẬN</em><b data-stay-in></b><small data-stay-in-date></small></span><i aria-hidden="true">→</i><span><em>TRẢ</em><b data-stay-out></b><small data-stay-out-date></small></span></span></div><div class="public-stay-footer-total"><small>Tổng tiền</small><strong data-stay-total></strong></div><button type="button" data-stay-confirm>Đặt phòng</button></footer></section>';
                document.body.appendChild(shade);
                staySheet = { shade, pick: null, choices: [], room: null, returnFocus: null };
                const close = () => {
                    shade.hidden = true;
                    document.documentElement.classList.remove('public-stay-sheet-open');
                    staySheet.returnFocus?.focus?.();
                };
                staySheet.close = close;
                shade.querySelector('[data-stay-close]').addEventListener('click', close);
                shade.addEventListener('pointerdown', event => { if (event.target === shade) close(); });
                shade.addEventListener('keydown', event => { if (event.key !== 'Escape') return; event.preventDefault(); close(); });
                shade.querySelector('[data-stay-confirm]').addEventListener('click', () => {
                    const option = staySheet.choices.find(x => x.id === staySheet.pick.id);
                    const out = option?.outs[staySheet.pick.out] || option?.outs[0];
                    state.extension = option && option.id !== 'slot' && out ? { key: selectionKey(), ...out } : null;
                    shade.hidden = true;
                    document.documentElement.classList.remove('public-stay-sheet-open');
                    updateSelectionBar();
                    refreshRows();
                    bookingModal.open(bookingUrl(staySheet.room), `${staySheet.room?.name || ''} · ${selectionSummary()}`);
                });
            }
            const current = chosenExtension();
            const selectedChoice = current
                ? choices.find(option => option.outs.some(out => out.checkInUtc === current.checkInUtc && out.checkOutUtc === current.checkOutUtc))
                : null;
            staySheet.choices = choices;
            staySheet.room = room;
            staySheet.returnFocus = returnFocus;
            staySheet.pick = selectedChoice
                ? { id: selectedChoice.id, out: Math.max(0, selectedChoice.outs.findIndex(out => out.checkOutUtc === current.checkOutUtc)) }
                : { id: choices[1]?.id || 'slot', out: 0 };
            const first = state.selected[0].slot;
            const last = state.selected[state.selected.length - 1].slot;
            const intro = [];
            if (first.earlyCheckInUtc) intro.push(`Phòng dọn xong lúc <b>${timeLabel(first.earlyCheckInUtc)}</b>, bạn có thể nhận sớm hơn giờ của khung.`);
            if (last.lateCheckOutUtc) intro.push(`Khung sau còn trống một phần, bạn có thể ở đến <b>${timeLabel(last.lateCheckOutUtc)}</b>.`);
            const price = Number(room?.stayExtensionPrice || 0);
            intro.push(price > 0 ? `Ở quá thời lượng khung tính thêm ${money(price)} mỗi 30 phút (phụ thu cố định).` : 'Không tính phụ thu khi ở thêm giờ.');
            staySheet.shade.querySelector('[data-stay-intro]').innerHTML = intro.join(' ');
            renderStaySheet();
            staySheet.shade.hidden = false;
            document.documentElement.classList.add('public-stay-sheet-open');
            staySheet.shade.querySelector('[role="radio"][aria-checked="true"]')?.focus();
        }
        function renderStaySheet() {
            const { shade, choices, pick } = staySheet;
            const savedExtension = state.extension;
            state.extension = null;
            const base = estimatedTotal();
            state.extension = savedExtension;
            const list = shade.querySelector('[data-stay-options]');
            list.replaceChildren();
            choices.forEach(option => {
                const on = option.id === pick.id;
                const out = option.outs[on ? Math.min(pick.out, option.outs.length - 1) : 0];
                const card = element('button', `public-stay-option${on ? ' is-on' : ''}`);
                card.type = 'button';
                card.setAttribute('role', 'radio');
                card.setAttribute('aria-checked', String(on));
                card.innerHTML = '<i aria-hidden="true"></i><span class="public-stay-option-body"><small></small><span class="public-stay-times"><span><em>NHẬN</em><strong data-in></strong></span><span aria-hidden="true">→</span><span><em>TRẢ</em><strong data-out></strong></span><span class="public-stay-duration"></span></span></span><span class="public-stay-price"><strong></strong><small></small></span>';
                card.querySelector('.public-stay-option-body > small').textContent = option.title;
                card.querySelector('[data-in]').textContent = timeLabel(out.checkInUtc);
                card.querySelector('[data-out]').textContent = timeLabel(out.checkOutUtc);
                card.querySelector('.public-stay-duration').textContent = out.duration;
                card.querySelector('.public-stay-price strong').textContent = money(base + out.fee);
                card.querySelector('.public-stay-price small').textContent = out.fee > 0 ? `+${money(out.fee)}` : 'Giá khung';
                card.addEventListener('click', () => { staySheet.pick = { id: option.id, out: on ? pick.out : 0 }; renderStaySheet(); shade.querySelector('[role="radio"][aria-checked="true"]')?.focus(); });
                list.appendChild(card);
                if (on && option.outs.length > 1) {
                    const chips = element('div', 'public-stay-outs');
                    chips.appendChild(element('span', null, 'Trả phòng lúc'));
                    const row = element('div');
                    option.outs.forEach((item, index) => {
                        const chip = element('button', `public-stay-out${index === pick.out ? ' is-on' : ''}`, `${timeLabel(item.checkOutUtc)} · ${option.id === 'late' ? (item.fee > 0 ? `+${money(item.fee)}` : 'giá khung') : item.duration}`);
                        chip.type = 'button';
                        chip.setAttribute('aria-pressed', String(index === pick.out));
                        chip.addEventListener('click', () => { staySheet.pick = { id: option.id, out: index }; renderStaySheet(); });
                        row.appendChild(chip);
                    });
                    chips.appendChild(row);
                    list.appendChild(chips);
                }
            });
            const option = choices.find(x => x.id === pick.id) || choices[0];
            const out = option.outs[Math.min(pick.out, option.outs.length - 1)];
            const shortDate = value => dateLabel(localDateKey(new Date(value), state.timeZone)).replace(' - ', ' ');
            shade.querySelector('[data-stay-summary]').textContent = `Bạn ở ${out.duration}${option.id === 'slot' ? ', đúng khung giờ' : ', giờ linh động'}`;
            shade.querySelector('[data-stay-in]').textContent = timeLabel(out.checkInUtc);
            shade.querySelector('[data-stay-out]').textContent = timeLabel(out.checkOutUtc);
            shade.querySelector('[data-stay-in-date]').textContent = shortDate(out.checkInUtc);
            shade.querySelector('[data-stay-out-date]').textContent = shortDate(out.checkOutUtc);
            shade.querySelector('[data-stay-confirm]').textContent = `Đặt ${timeLabel(out.checkInUtc)} – ${timeLabel(out.checkOutUtc)}`;
            shade.querySelector('[data-stay-total]').textContent = money(base + out.fee);
        }

        function resetRoom() {
            state.multi = useMultiRoomLayout();
            state.requestVersion += 1;
            state.abort?.abort();
            state.abort = new AbortController();
            state.renderedRange = '';
            state.renderVersion += 1;
            state.roomData = new Map();
            state.dates = [];
            state.nextFrom = calendarStart;
            state.loading = false;
            state.renderQueued = false;
            state.batchRequestedInGesture = false;
            state.lastScrollInputAt = 0;
            state.selected = [];
            state.selectedRoomId = null;
            updateSelectionBar();
            viewport.scrollTop = 0;
            viewport.scrollLeft = 0;
            viewport.classList.toggle('is-multi', state.multi);
            head.replaceChildren();
            rows.replaceChildren();
            topSpacer.style.height = '0';
            bottomSpacer.style.height = '0';
            renderRoombar();
            startAdmissionStream(state.multi ? null : currentRoom());
            if (!visibleRooms().length) {
                status.textContent = groups.length > 1 ? 'Hãy chọn ít nhất một cơ sở để xem lịch phòng.' : 'Chưa có phòng được xuất bản để hiển thị.';
                status.className = 'public-v2-status show';
                section.classList.remove('loading');
                return;
            }
            status.textContent = 'Đang tải lịch phòng…';
            status.className = 'public-v2-status show';
            section.classList.add('loading');
            void loadNextBatch();
        }

        function readStoredGroups() {
            try {
                const stored = JSON.parse(window.localStorage.getItem(branchStorageKey) || 'null');
                if (Array.isArray(stored)) return stored.filter(key => groups.some(group => group.key === key));
            } catch { /* storage may be unavailable */ }
            return null;
        }
        function storeGroups() {
            try { window.localStorage.setItem(branchStorageKey, JSON.stringify([...state.activeGroups])); } catch { /* ignore */ }
        }
        function renderBranches() {
            branchBox.hidden = groups.length < 2;
            if (groups.length < 2) return;
            branchList.replaceChildren();
            groups.forEach(group => {
                const label = element('label', state.activeGroups.has(group.key) ? 'is-checked' : '');
                const input = element('input');
                input.type = 'checkbox';
                input.checked = state.activeGroups.has(group.key);
                input.addEventListener('change', () => {
                    if (input.checked) state.activeGroups.add(group.key);
                    else state.activeGroups.delete(group.key);
                    label.classList.toggle('is-checked', input.checked);
                    state.roomIndex = 0;
                    storeGroups();
                    resetRoom();
                });
                label.appendChild(input);
                label.appendChild(element('span', null, group.name));
                label.appendChild(element('small', null, String(group.rooms.length)));
                branchList.appendChild(label);
            });
        }
        function setAllGroups(on) {
            state.activeGroups = new Set(on ? groups.map(group => group.key) : []);
            state.roomIndex = 0;
            storeGroups();
            renderBranches();
            resetRoom();
        }

        const changeRoom = amount => {
            const list = groupRooms();
            if (!list.length || state.multi) return;
            state.roomIndex = (state.roomIndex + amount + list.length) % list.length;
            resetRoom();
        };
        host.querySelector('[data-room-prev]').addEventListener('click', () => changeRoom(-1));
        coverButton.addEventListener('click', () => openRoomAlbum(visibleRooms()[0], coverButton));
        strip.addEventListener('click', event => {
            const chip = event.target.closest('button');
            if (!chip) return;
            if (chip.hasAttribute('data-room-all-open')) { openRoomList(chip); return; }
            const index = Number(chip.dataset.roomIndex);
            if (index === Math.min(state.roomIndex, groupRooms().length - 1)) openRoomAlbum(groupRooms()[index], chip);
            else selectRoom(index);
        });
        overview.querySelector('[data-room-all-open]').addEventListener('click', event => openRoomList(event.currentTarget));
        const headRoomFrom = event => event.target.closest?.('.public-v2-head-room.has-photos');
        head.addEventListener('click', event => {
            const cell = headRoomFrom(event);
            if (cell) openRoomAlbum(roomById(cell.dataset.roomId), cell);
        });
        head.addEventListener('keydown', event => {
            const cell = headRoomFrom(event);
            if (!cell || !['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            openRoomAlbum(roomById(cell.dataset.roomId), cell);
        });
        host.querySelector('[data-room-next]').addEventListener('click', () => changeRoom(1));
        host.querySelector('[data-branch-all]').addEventListener('click', () => setAllGroups(true));
        host.querySelector('[data-branch-none]').addEventListener('click', () => setAllGroups(false));
        viewport.addEventListener('wheel', () => beginScrollGesture(), { passive: true });
        viewport.addEventListener('touchstart', () => beginScrollGesture(true), { passive: true });
        viewport.addEventListener('pointerdown', event => {
            if (event.pointerType !== 'touch') beginScrollGesture(true);
        }, { passive: true });
        viewport.addEventListener('keydown', event => {
            if (['ArrowDown', 'PageDown', 'End', ' '].includes(event.key)) beginScrollGesture(true);
        });
        viewport.addEventListener('scroll', handleViewportScroll, { passive: true });
        host.querySelector('[data-selection-clear]').addEventListener('click', () => { state.selected = []; status.className = 'public-v2-status'; updateSelectionBar(); refreshRows(); });
        host.querySelector('[data-selection-book]').addEventListener('click', event => {
            if (currentRoom()?.isBookingLocked || !state.selected.length) return;
            const room = currentRoom();
            const choices = extensionChoices();
            if (choices.length) { openStaySheet(room, choices, event.currentTarget); return; }
            bookingModal.open(bookingUrl(room), `${room?.name || ''} · ${selectionSummary()}`);
        });
        window.addEventListener('message', event => {
            if (event.origin !== window.location.origin || event.data?.type !== 'delong-booking-conflict') return;
            resetRoom();
            status.textContent = 'Một khung vừa được khách khác giữ. Lịch đã được cập nhật, vui lòng chọn lại.';
            status.className = 'public-v2-status show error';
        });
        const handleWidthChange = () => { if (useMultiRoomLayout() !== state.multi) resetRoom(); };
        if (wideQuery.addEventListener) wideQuery.addEventListener('change', handleWidthChange);
        else if (wideQuery.addListener) wideQuery.addListener(handleWidthChange);
        if ('ResizeObserver' in window) new ResizeObserver(queueRender).observe(viewport);
        else window.addEventListener('resize', queueRender, { passive: true });

        if (!rooms.length) {
            roombar.hidden = true;
            overview.hidden = true;
            status.textContent = 'Chưa có phòng được xuất bản để hiển thị.';
            status.className = 'public-v2-status show';
        } else {
            // Default: remembered branches, else every branch when the total stays readable, else the first branch.
            const stored = readStoredGroups();
            state.activeGroups = new Set(stored && stored.length ? stored : (rooms.length <= 12 ? groups.map(group => group.key) : [groups[0].key]));
            renderBranches();
            [...new Set(rooms.map(room => room.siteSlug || ''))].forEach(siteSlug => {
                const policyUrl = siteSlug ? `/api/public/booking-policy?siteSlug=${encodeURIComponent(siteSlug)}` : '/api/public/booking-policy';
                fetch(policyUrl, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(x => x.ok ? x.json() : null).then(x => { if (x) state.policies.set(siteSlug, x); }).catch(() => {});
            });
            resetRoom();
        }
    });
})();
