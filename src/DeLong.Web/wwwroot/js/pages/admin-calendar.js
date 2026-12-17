(function () {
    const root = document.getElementById('calendar-page');
    if (!root) return;

    const initial = JSON.parse(document.getElementById('calendar-page-data').textContent || '{}');
    const { createApp } = Vue;
    const timeZone = initial.timeZoneId || 'Asia/Ho_Chi_Minh';
    const utcOffset = initial.utcOffset || '+07:00';
    let dateRangePicker = null;

    function parseDateKey(key) {
        const [year, month, day] = key.split('-').map(Number);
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

    function dayDistance(fromKey, toKey) {
        return Math.round((parseDateKey(toKey) - parseDateKey(fromKey)) / 86400000);
    }

    function toInputValue(dayKey, time) {
        return `${dayKey}T${time}`;
    }

    function utcToLocalInput(value) {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).formatToParts(new Date(value));
        const get = type => parts.find(part => part.type === type)?.value || '';
        return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
    }

    const calendarApp = createApp({
        data() {
            const finePointer = window.matchMedia ? window.matchMedia('(pointer: fine)').matches : true;
            return {
                propertyId: initial.propertyId,
                timeZoneId: timeZone,
                startDate: initial.startDate,
                rangeDays: Math.max(1, Math.min(31, Number(initial.rangeDays || 7))),
                today: initial.today,
                rooms: initial.rooms || [],
                bookings: initial.bookings || [],
                calendarColors: initial.calendarDisplaySettings || {},
                canManage: window.DeLongCalendarCanManage === true,
                dragEnabled: window.DeLongCalendarCanManage === true && finePointer && window.innerWidth > 820,
                drag: { bookingId: null, overKey: '' },
                moveConfirm: { open: false, booking: null, room: null, day: null },
                statusConfirm: { open: false, action: null, title: '', message: '', confirmLabel: '' },
                saving: false,
                paymentEdited: false,
                editor: { open: false, mode: 'create' },
                saveError: '',
                timeConflicts: { key: '', items: [], timer: null, serial: 0 },
                createDraft: null,
                draftRestoredAt: '',
                selectedLockSlot: null,
                rateSuggestions: { scope: '', rates: [], loading: false, error: '', serial: 0 },
                ratePresetStamp: null,
                priceQuote: { key: '', slots: [], total: 0, error: '', serial: 0 },
                quickBlock: { open: false, scope: 'slot', roomId: '', start: '', end: '', reason: '', error: '', conflicts: [], acknowledged: false },
                selectedBooking: null,
                additionalPayment: { amount: 0, method: 1 },
                guestDetails: { loading: false, error: '', customerEmail: '', guestCount: 1, documents: [] },
                identityFiles: { front: null, back: null },
                identityPreviews: { front: '', back: '' },
                selectedDayKey: initial.today,
                form: {},
                toast: { show: false, message: '', type: 'success', timer: null }
            };
        },
        computed: {
            conflictCheckKey() {
                if (!this.editor.open || !['create', 'edit'].includes(this.editor.mode)) return '';
                const form = this.form || {};
                if (!form.roomId || !form.checkInLocal || !form.checkOutLocal) return '';
                return `${form.roomId}|${form.checkInLocal}|${form.checkOutLocal}|${this.editor.mode === 'edit' ? this.selectedBooking?.id || '' : ''}`;
            },
            // The stay that would block the chosen check-in (it starts before and ends after it):
            // offer to move check-in to its check-out time.
            conflictMoveTo() {
                if (!this.timeConflicts.items.length || !this.form.checkInLocal) return '';
                const checkIn = new Date(`${this.form.checkInLocal}${utcOffset}`).getTime();
                const checkOut = new Date(`${this.form.checkOutLocal}${utcOffset}`).getTime();
                const before = this.timeConflicts.items.filter(item => new Date(item.startUtc).getTime() <= checkIn);
                if (!before.length || before.length !== this.timeConflicts.items.length) return '';
                const end = Math.max(...before.map(item => new Date(item.endUtc).getTime()));
                return end < checkOut ? utcToLocalInput(new Date(end).toISOString()) : '';
            },
            days() {
                return Array.from({ length: this.rangeDays }, (_, index) => {
                    const key = addDays(this.startDate, index);
                    const value = parseDateKey(key);
                    return {
                        key,
                        label: new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(value),
                        weekday: new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'UTC' }).format(value)
                    };
                });
            },
            rangeLabel() {
                const first = this.days[0];
                const last = this.days[this.days.length - 1];
                return `${first.label} – ${last.label}`;
            },
            activeRooms() {
                return this.rooms.filter(x => x.isActive).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
            },
            selectedRoom() {
                return this.rooms.find(x => x.id === this.form.roomId) || null;
            },
            selectedRoomRates() {
                return (this.selectedRoom?.rates || []).filter(x => x.isActive && Number(x.type) !== 2).sort((a, b) => a.sortOrder - b.sortOrder);
            },
            selectedRoomRateOptions() {
                const scope = `${this.form.roomId}:${this.selectedDayKey}`;
                return this.selectedRoomRates.map(rate => {
                    const suggestion = this.editor.mode === 'create' && this.rateSuggestions.scope === scope
                        ? this.rateSuggestions.rates.find(x => x.rateId === rate.id) : null;
                    const start = suggestion?.suggestedStartUtc ? utcToLocalInput(suggestion.suggestedStartUtc).slice(11) : rate.startTime;
                    const end = suggestion ? utcToLocalInput(suggestion.endUtc).slice(11) : rate.endTime;
                    return { ...rate, labelStart: start, labelEnd: end, unavailable: !!suggestion && !suggestion.suggestedStartUtc };
                });
            },
            totalAmount() {
                return Math.max(0, Number(this.form.roomAmount || 0) + Number(this.form.extraAmount || 0) + (this.editor.mode === 'edit' ? Number(this.selectedBooking?.specialSurchargeAmount || 0) : 0) - Number(this.form.discountAmount || 0));
            },
            paymentLimit() {
                const paid = this.editor.mode === 'edit' ? Number(this.selectedBooking?.paidAmount || 0) : 0;
                return Math.max(0, this.totalAmount - paid);
            }
        },
        watch: {
            totalAmount() { this.syncDefaultPayment(); },
            conflictCheckKey() { this.scheduleConflictCheck(); }
        },
        methods: {
            syncDefaultPayment() {
                if (this.editor.mode === 'create' && !this.paymentEdited) this.form.initialPaymentAmount = this.totalAmount;
            },
            setInitialPayment(value) {
                this.paymentEdited = true;
                this.form.initialPaymentAmount = value;
            },
            emptyForm() {
                return {
                    roomId: '', rateId: '', customerId: null, customerName: '', customerPhone: '',
                    checkInLocal: '', checkOutLocal: '', status: 2,
                    roomAmount: 0, extraAmount: 0, discountAmount: 0,
                    initialPaymentAmount: 0, initialPaymentMethod: 1,
                    source: '', note: '', displayColor: '', customerEmail: '', guestCount: 2
                };
            },
            money(value) {
                return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value || 0);
            },
            formatInProperty(utcValue, options) {
                return new Intl.DateTimeFormat('vi-VN', Object.assign({ timeZone }, options)).format(new Date(utcValue));
            },
            timeText(utcValue) {
                return this.formatInProperty(utcValue, { hour: '2-digit', minute: '2-digit', hour12: false });
            },
            dateTimeText(utcValue) {
                return this.formatInProperty(utcValue, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
            },
            shortDateText(utcValue) {
                return this.formatInProperty(utcValue, { day: '2-digit', month: '2-digit' });
            },
            dateKeyText(value) {
                if (!value) return '—';
                return new Intl.DateTimeFormat('vi-VN', {
                    day: '2-digit', month: '2-digit', year: 'numeric', weekday: 'short', timeZone: 'UTC'
                }).format(parseDateKey(value));
            },
            localDateKey(utcValue) {
                return utcToLocalInput(utcValue).slice(0, 10);
            },
            timeRange(booking) {
                return `${this.timeText(booking.checkInUtc)} → ${this.timeText(booking.checkOutUtc)}`;
            },
            multiDayLabel(booking) {
                const nights = Number(booking.nightCount || 0);
                return `${nights || '?'} đêm · ${this.shortDateText(booking.checkInUtc)} → ${this.shortDateText(booking.checkOutUtc)}`;
            },
            statusText(status) {
                return ({ 0: 'Yêu cầu', 1: 'Giữ phòng', 2: 'Đã xác nhận', 3: 'Đã xác nhận', 4: 'Hoàn tất', 5: 'Đã hủy', 6: 'Không đến' })[status] || `#${status}`;
            },
            bookingVisual(booking) {
                const visual = this.automaticBookingVisual(booking);
                if (Number(booking?.balanceAmount || 0) > 0) return visual;
                if (![5, 6].includes(Number(booking?.status)) && String(booking?.note || '').trim())
                    return { color: this.calendarColors.specialRequestColor || '#7C5CC4', label: 'Có yêu cầu đặc biệt' };
                // Giờ linh động / nhiều khung keep their own colour even when a manual colour was saved.
                if (visual.key === 'flexible' || visual.key === 'mixed') return visual;
                return booking?.displayColor ? { ...visual, color: booking.displayColor, manual: true } : visual;
            },
            automaticBookingVisual(booking) {
                const colors = this.calendarColors;
                if (Number(booking?.balanceAmount || 0) > 0) return { color: colors.unpaidColor || '#C94B4B', label: 'Chưa thanh toán hết' };
                if (String(booking?.note || '').trim()) return { color: colors.specialRequestColor || '#7C5CC4', label: 'Có yêu cầu đặc biệt' };
                if (booking?.isFlexibleTime ?? (Number(booking?.type) === 0 && !booking?.roomRateId && Number(booking?.rateSegmentCount || 0) === 0))
                    return { key: 'flexible', color: colors.flexibleTimeColor || '#D6A72C', label: 'Giờ linh động' };
                if (booking?.isMixedSlot ?? (Number(booking?.rateSegmentCount || 0) > 1)) return { key: 'mixed', color: colors.mixedSlotColor || '#287D9B', label: 'Booking nhiều khung' };
                if (Number(booking?.status) === 0) return { color: colors.requestedColor || '#64748B', label: 'Yêu cầu' };
                if (Number(booking?.status) === 1) return { color: colors.heldColor || '#D39B3C', label: 'Giữ phòng' };
                return { color: colors.confirmedColor || '#397967', label: Number(booking?.status) === 4 ? 'Hoàn tất' : 'Đã xác nhận' };
            },
            bookingStyle(booking, dayKey, roomId) {
                return {
                    '--booking-span': booking.type === 1 && booking.status !== 0 ? this.bookingSpan(booking, dayKey) : 1,
                    '--booking-lane': this.calendarBookingLane(roomId, booking),
                    '--booking-display-color': this.bookingVisual(booking).color,
                    backgroundImage: 'none'
                };
            },
            activeBookingRows(roomId) {
                return this.bookings.filter(x => x.roomId === roomId && [0, 1, 2, 3, 4].includes(Number(x.status)));
            },
            lockingBookingRows(roomId) {
                return this.bookings.filter(x => x.roomId === roomId && [1, 2, 3].includes(Number(x.status)));
            },
            cellHasBooking(roomId, dayKey) {
                const start = new Date(`${dayKey}T00:00:00${utcOffset}`);
                const end = new Date(`${addDays(dayKey, 1)}T00:00:00${utcOffset}`);
                return this.lockingBookingRows(roomId).some(x => new Date(x.checkInUtc) < end && start < new Date(x.checkOutUtc));
            },
            bookingsToRender(roomId, dayKey) {
                return this.activeBookingRows(roomId)
                    .filter(booking => {
                        const checkInKey = this.localDateKey(booking.checkInUtc);
                        if (Number(booking.type) !== 1 || Number(booking.status) === 0) return checkInKey === dayKey;
                        const visibleStart = checkInKey < this.startDate ? this.startDate : checkInKey;
                        const lastVisible = this.days[this.days.length - 1].key;
                        const checkOutKey = this.localDateKey(booking.checkOutUtc);
                        return dayKey === visibleStart && visibleStart <= lastVisible && checkOutKey >= this.startDate;
                    })
                    .sort((a, b) => new Date(a.checkInUtc) - new Date(b.checkInUtc));
            },
            bookingSpan(booking, dayKey) {
                if (Number(booking.type) !== 1 || Number(booking.status) === 0) return 1;
                const lastVisible = this.days[this.days.length - 1].key;
                const checkoutKey = this.localDateKey(booking.checkOutUtc);
                const endKey = checkoutKey > lastVisible ? lastVisible : checkoutKey;
                return Math.max(1, Math.min(7, dayDistance(dayKey, endKey) + 1));
            },
            calendarLaneMap(roomId) {
                const lastVisible = this.days[this.days.length - 1]?.key || this.startDate;
                const rows = this.activeBookingRows(roomId)
                    .map(booking => {
                        const checkInKey = this.localDateKey(booking.checkInUtc);
                        const checkOutKey = this.localDateKey(booking.checkOutUtc);
                        const start = checkInKey < this.startDate ? this.startDate : checkInKey;
                        const spansDays = checkInKey !== checkOutKey && Number(booking.status) !== 0;
                        const end = spansDays ? (checkOutKey > lastVisible ? lastVisible : checkOutKey) : start;
                        return { booking, start, end };
                    })
                    .filter(item => item.start <= lastVisible && item.end >= this.startDate)
                    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || new Date(a.booking.checkInUtc) - new Date(b.booking.checkInUtc));

                const laneEnds = [];
                const lanes = new Map();
                for (const item of rows) {
                    let lane = laneEnds.findIndex(end => end < item.start);
                    if (lane < 0) lane = laneEnds.length;
                    laneEnds[lane] = item.end;
                    lanes.set(item.booking.id, lane);
                }
                return { lanes, count: Math.max(1, laneEnds.length) };
            },
            calendarBookingLane(roomId, booking) {
                return this.calendarLaneMap(roomId).lanes.get(booking.id) || 0;
            },
            calendarLaneCount(roomId) {
                return this.calendarLaneMap(roomId).count;
            },
            canDragBooking(booking) {
                return this.dragEnabled && booking && [0, 1, 2].includes(Number(booking.status));
            },
            dragKey(roomId, dayKey) {
                return `${roomId}:${dayKey}`;
            },
            startBookingDrag(booking, event) {
                if (!this.canDragBooking(booking)) {
                    event.preventDefault();
                    return;
                }
                this.drag.bookingId = booking.id;
                this.drag.overKey = '';
                if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', booking.id);
                }
                const element = event.currentTarget;
                requestAnimationFrame(() => element?.classList.add('is-dragging'));
            },
            endBookingDrag(event) {
                event.currentTarget?.classList.remove('is-dragging');
                this.drag.bookingId = null;
                this.drag.overKey = '';
            },
            dragOverCell(room, day, event) {
                if (!this.dragEnabled || !this.drag.bookingId) return;
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
                this.drag.overKey = this.dragKey(room.id, day.key);
            },
            dragLeaveCell(room, day, event) {
                if (event.currentTarget?.contains(event.relatedTarget)) return;
                const key = this.dragKey(room.id, day.key);
                if (this.drag.overKey === key) this.drag.overKey = '';
            },
            dropBooking(room, day, event) {
                if (!this.dragEnabled) return;
                event.preventDefault();
                const bookingId = this.drag.bookingId || event.dataTransfer?.getData('text/plain');
                const booking = this.bookings.find(x => x.id === bookingId);
                this.drag.overKey = '';
                if (!booking || !this.canDragBooking(booking)) return;

                const sameRoom = booking.roomId === room.id;
                const sameDate = this.localDateKey(booking.checkInUtc) === day.key;
                if (sameRoom && sameDate) {
                    this.notify('Lượt đặt đang ở đúng vị trí này.', 'success');
                    return;
                }

                this.moveConfirm = { open: true, booking, room, day };
            },
            closeMoveConfirm() {
                if (this.saving) return;
                this.moveConfirm = { open: false, booking: null, room: null, day: null };
            },
            async confirmBookingMove() {
                const booking = this.moveConfirm.booking;
                const room = this.moveConfirm.room;
                const day = this.moveConfirm.day;
                if (!booking || !room || !day) return;

                this.saving = true;
                try {
                    const updated = await DeLongApi.post(
                        `/api/admin/properties/${this.propertyId}/bookings/${booking.id}/move`,
                        { roomId: room.id, targetDate: day.key });
                    const index = this.bookings.findIndex(x => x.id === updated.id);
                    if (index >= 0) this.bookings.splice(index, 1, updated);
                    if (this.selectedBooking?.id === updated.id) this.selectedBooking = updated;
                    this.moveConfirm = { open: false, booking: null, room: null, day: null };
                    this.notify(`Đã chuyển ${updated.code} sang ${updated.roomName} · ${this.dateKeyText(this.localDateKey(updated.checkInUtc))}.`, 'success');
                } catch (error) {
                    const marker = `${error?.problem?.code || ''} ${error?.problem?.type || ''}`.toLowerCase();
                    if (error?.status === 409 || marker.includes('booking_conflict')) {
                        this.notify('Không thể chuyển: phòng đích đã có lượt đặt trùng thời gian.', 'error');
                    } else if (marker.includes('target_room_no_nightly_rate')) {
                        this.notify('Phòng đích chưa có giá “Lưu trú theo đêm”. Hãy cấu hình giá trước khi chuyển.', 'error');
                    } else {
                        this.notify(error?.message || 'Không thể chuyển lượt đặt.', 'error');
                    }
                } finally {
                    this.saving = false;
                }
            },
            moveRange(amount) {
                const target = addDays(this.startDate, amount);
                this.openCalendarRange(target, addDays(target, this.rangeDays - 1));
            },
            goToday() {
                this.openCalendarRange(addDays(this.today, -1), addDays(this.today, this.rangeDays - 2));
            },
            openCalendarRange(from, to) {
                const query = new URLSearchParams({ propertyId: this.propertyId, from, to });
                window.location.assign(`/Admin/CalendarV2?${query}`);
            },
            openCreate(room, day, options = {}) {
                if (!this.canManage) return;
                const selectedRoom = room || this.activeRooms.find(x => !x.isBookingLocked) || null;
                if (!selectedRoom || selectedRoom.isBookingLocked) return this.notify('Phòng đang tạm ngừng nhận đặt phòng. Vui lòng chọn phòng khác.', 'error');
                this.saveError = '';
                this.draftRestoredAt = '';
                if (!options.fresh && this.restoreCreateDraft(selectedRoom)) return;
                this.discardCreateDraft();
                this.selectedDayKey = day?.key || this.today;
                this.selectedLockSlot = null;
                this.ratePresetStamp = null;
                this.rateSuggestions.scope = '';
                this.rateSuggestions.rates = [];
                this.paymentEdited = false;
                this.form = this.emptyForm();
                this.form.guestCount = Math.min(2, Math.max(1, Number(selectedRoom?.capacity || 2)));
                if (selectedRoom) this.form.roomId = selectedRoom.id;
                this.editor = { open: true, mode: 'create' };
                this.selectedBooking = null;
                this.resetGuestEditor();

                const firstRate = (selectedRoom?.rates || []).filter(x => x.isActive && Number(x.type) !== 2).sort((a, b) => a.sortOrder - b.sortOrder)[0];
                if (firstRate) {
                    this.form.rateId = firstRate.id;
                    this.$nextTick(() => this.applyRate());
                } else {
                    this.form.checkInLocal = toInputValue(this.selectedDayKey, '14:00');
                    this.form.checkOutLocal = toInputValue(this.selectedDayKey, '17:00');
                }
                this.$nextTick(() => this.loadRateSuggestions());
            },
            async openEditBooking(booking) {
                if (!this.canEditBooking(booking)) return;
                this.saveError = '';
                this.draftRestoredAt = '';
                const checkInLocal = utcToLocalInput(booking.checkInUtc);
                this.selectedDayKey = checkInLocal.slice(0, 10);
                this.selectedBooking = booking;
                this.form = {
                    roomId: booking.roomId,
                    rateId: '',
                    customerId: booking.customerId,
                    customerName: booking.customerName,
                    customerPhone: booking.customerPhone,
                    checkInLocal,
                    checkOutLocal: utcToLocalInput(booking.checkOutUtc),
                    status: booking.status,
                    roomAmount: Number(booking.roomAmount || 0),
                    extraAmount: Number(booking.extraAmount || 0),
                    discountAmount: Number(booking.discountAmount || 0),
                    source: booking.source || '',
                    note: booking.note || '', displayColor: booking.displayColor || '', customerEmail: '', guestCount: 1,
                    initialPaymentAmount: 0, initialPaymentMethod: 1
                };
                this.editor = { open: true, mode: 'edit' };
                await this.loadGuestDetails(booking.id, true);
                this.form.customerEmail = this.guestDetails.customerEmail || '';
                this.form.guestCount = Number(this.guestDetails.guestCount || 1);
            },
            roomChanged() {
                this.form.rateId = '';
                if (this.editor.mode !== 'create') return;
                const rate = this.selectedRoomRates[0];
                if (rate) {
                    this.form.rateId = rate.id;
                    this.applyRate();
                }
                this.loadRateSuggestions();
            },
            bookingTimeChanged() {
                this.ratePresetStamp = null;
                this.$nextTick(() => this.requestPriceQuote());
                const day = this.form.checkInLocal?.slice(0, 10);
                if (this.editor.mode === 'create' && day && day !== this.selectedDayKey) {
                    this.selectedDayKey = day;
                    this.loadRateSuggestions();
                }
            },
            async loadRateSuggestions() {
                if (this.editor.mode !== 'create' || !this.form.roomId) return;
                const serial = ++this.rateSuggestions.serial;
                const scope = `${this.form.roomId}:${this.selectedDayKey}`;
                this.rateSuggestions.loading = true;
                this.rateSuggestions.error = '';
                try {
                    const data = await DeLongApi.get(`/api/admin/properties/${this.propertyId}/operations/booking-time-suggestions/rooms/${this.form.roomId}?date=${encodeURIComponent(this.selectedDayKey)}`);
                    if (serial !== this.rateSuggestions.serial || scope !== `${this.form.roomId}:${this.selectedDayKey}` || this.editor.mode !== 'create' || !this.editor.open) return;
                    this.rateSuggestions.rates = data.rates;
                    this.rateSuggestions.scope = scope;
                    const stamp = this.ratePresetStamp;
                    if (stamp && stamp.rateId === this.form.rateId && stamp.start === this.form.checkInLocal && stamp.end === this.form.checkOutLocal) this.applyRate();
                } catch (error) {
                    if (serial === this.rateSuggestions.serial) this.rateSuggestions.error = error.message || 'Không tải được giờ gợi ý.';
                } finally {
                    if (serial === this.rateSuggestions.serial) this.rateSuggestions.loading = false;
                }
            },
            applyRate() {
                const rate = this.selectedRoomRates.find(x => x.id === this.form.rateId);
                if (!rate) return;
                this.form.checkInLocal = toInputValue(this.selectedDayKey, rate.startTime);
                const checkoutDay = Number(rate.type) === 1 || rate.isOvernight ? addDays(this.selectedDayKey, 1) : this.selectedDayKey;
                this.form.checkOutLocal = toInputValue(checkoutDay, rate.endTime);
                const suggestion = this.editor.mode === 'create' && this.rateSuggestions.scope === `${this.form.roomId}:${this.selectedDayKey}`
                    ? this.rateSuggestions.rates.find(x => x.rateId === rate.id) : null;
                if (suggestion?.suggestedStartUtc) {
                    this.form.checkInLocal = utcToLocalInput(suggestion.suggestedStartUtc);
                    this.form.checkOutLocal = utcToLocalInput(suggestion.endUtc);
                }
                this.ratePresetStamp = { rateId: rate.id, start: this.form.checkInLocal, end: this.form.checkOutLocal };
                this.form.roomAmount = Number(rate.price || 0);
                this.requestPriceQuote();
            },
            priceQuoteSummary() {
                const quote = this.priceQuote;
                if (quote.slots.length < 2 || quote.key !== this.priceQuoteKey()) return '';
                const days = new Set(quote.slots.map(x => x.date)).size;
                const parts = quote.slots.map(x => `${x.rateName}${days > 1 ? ` (${x.date.slice(8, 10)}/${x.date.slice(5, 7)})` : ''} ${this.money(x.listPrice)}`);
                const listTotal = quote.slots.reduce((sum, x) => sum + Number(x.listPrice || 0), 0);
                const notes = [];
                if (Math.abs(listTotal - Number(quote.total)) >= 1) notes.push(`sau giảm giá/phụ thu: ${this.money(quote.total)}`);
                const special = quote.slots.find(x => x.specialDayName);
                if (special) notes.push(`ngày ${special.specialDayName}`);
                return `Tính theo ${quote.slots.length} ca: ${parts.join(' + ')}${notes.length ? ` · ${notes.join(' · ')}` : ''}. Có thể sửa tay.`;
            },
            priceQuoteKey() {
                return `${this.form.roomId}|${this.form.rateId || ''}|${this.form.checkInLocal}|${this.form.checkOutLocal}`;
            },
            // Prices the stay like the guest website: every ca it touches is added (weekend, special day,
            // combo and full-day rules included). Runs only after staff pick a ca or change the times,
            // and staff can still type another price afterwards.
            async requestPriceQuote() {
                const quote = this.priceQuote;
                const serial = ++quote.serial;
                quote.key = ''; quote.slots = []; quote.total = 0; quote.error = '';
                if (!this.editor.open || !['create', 'edit'].includes(this.editor.mode)) return;
                const rate = this.selectedRoomRates.find(x => x.id === this.form.rateId) || null;
                if (Number(rate?.type) === 2 || !this.form.roomId || !this.form.checkInLocal || !this.form.checkOutLocal) return;
                const key = this.priceQuoteKey();
                try {
                    const query = new URLSearchParams({ from: `${this.form.checkInLocal}${utcOffset}`, to: `${this.form.checkOutLocal}${utcOffset}` });
                    if (rate) query.set('rateId', rate.id);
                    const data = await DeLongApi.get(`/api/admin/properties/${this.propertyId}/operations/booking-price-quote/rooms/${this.form.roomId}?${query}`);
                    if (serial !== quote.serial || key !== this.priceQuoteKey() || !data || !Array.isArray(data.slots) || !data.slots.length) return;
                    quote.key = key;
                    quote.slots = data.slots;
                    quote.total = Number(data.total || 0);
                    // On edit, the booking's saved holiday surcharge is already added to the total separately.
                    const savedSurcharge = this.editor.mode === 'edit' ? Number(this.selectedBooking?.specialSurchargeAmount || 0) : 0;
                    this.form.roomAmount = Math.max(0, quote.total - savedSurcharge);
                } catch (error) {
                    if (serial === quote.serial) quote.error = error.message || 'Không tính được giá theo ca.';
                }
            },
            async openBooking(booking) {
                this.selectedBooking = booking;
                this.additionalPayment = { amount: 0, method: 1 };
                this.editor = { open: true, mode: 'view' };
                await this.loadGuestDetails(booking.id);
            },
            scheduleConflictCheck() {
                clearTimeout(this.timeConflicts.timer);
                const key = this.conflictCheckKey;
                if (!key) { this.timeConflicts.items = []; this.timeConflicts.key = ''; return; }
                if (key === this.timeConflicts.key) return;
                this.timeConflicts.timer = setTimeout(() => this.checkTimeConflicts(key), 350);
            },
            // Warn while staff pick times, before they fill in the guest and press save. Read-only:
            // the server still decides on save, this only shows the same overlap earlier.
            async checkTimeConflicts(key) {
                const serial = ++this.timeConflicts.serial;
                const [roomId, checkIn, checkOut, excludeId] = key.split('|');
                const from = new Date(`${checkIn}${utcOffset}`);
                const to = new Date(`${checkOut}${utcOffset}`);
                if (!(to > from)) { this.timeConflicts.items = []; this.timeConflicts.key = key; return; }
                const query = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
                if (excludeId) query.set('excludeBookingId', excludeId);
                try {
                    const items = await DeLongApi.get(`/api/admin/properties/${this.propertyId}/operations/booking-conflicts/rooms/${roomId}?${query}`);
                    if (serial !== this.timeConflicts.serial || key !== this.conflictCheckKey) return;
                    this.timeConflicts.items = Array.isArray(items) ? items : [];
                    this.timeConflicts.key = key;
                } catch {
                    if (serial === this.timeConflicts.serial) this.timeConflicts.items = [];
                }
            },
            conflictText(item) {
                const range = `${this.timeText(item.startUtc)} ${this.formatInProperty(item.startUtc, { day: '2-digit', month: '2-digit' })} → ${this.timeText(item.endUtc)} ${this.formatInProperty(item.endUtc, { day: '2-digit', month: '2-digit' })}`;
                return item.isRoomBlock
                    ? `Phòng tạm khóa ${range}${item.reason ? ` (${item.reason})` : ''}`
                    : `Trùng lượt ${item.code}${item.customerName ? ` · ${item.customerName}` : ''} · ${range}`;
            },
            moveCheckInAfterConflict() {
                if (!this.conflictMoveTo) return;
                this.form.checkInLocal = this.conflictMoveTo;
                this.ratePresetStamp = null;
            },
            closeEditor() {
                if (this.saving) return;
                if (this.editor.open && this.editor.mode === 'create') this.keepCreateDraft();
                this.editor.open = false;
                this.saveError = '';
                this.closeStatusConfirm();
            },
            // A create form closed without saving (Hủy, ×, a tap outside, or after a failed save) keeps
            // what staff typed, including CCCD photos, so reopening the same room does not start over.
            keepCreateDraft() {
                const form = this.form || {};
                const hasInput = (form.customerName || '').trim() || (form.customerPhone || '').trim() || (form.note || '').trim() ||
                    this.identityFiles.front || this.identityFiles.back;
                if (!hasInput || !form.roomId) return this.discardCreateDraft();
                this.createDraft = {
                    form: { ...form },
                    dayKey: this.selectedDayKey,
                    identityFiles: { ...this.identityFiles },
                    paymentEdited: this.paymentEdited,
                    savedAt: Date.now()
                };
            },
            discardCreateDraft() {
                this.createDraft = null;
                this.draftRestoredAt = '';
            },
            restoreCreateDraft(room) {
                const draft = this.createDraft;
                if (!draft || draft.form.roomId !== room.id || Date.now() - draft.savedAt > 3 * 60 * 60 * 1000) return false;
                this.selectedDayKey = draft.dayKey;
                this.selectedLockSlot = null;
                this.ratePresetStamp = null;
                this.rateSuggestions.scope = '';
                this.rateSuggestions.rates = [];
                this.paymentEdited = draft.paymentEdited;
                this.selectedBooking = null;
                this.resetGuestEditor();
                this.form = { ...draft.form };
                for (const side of ['front', 'back']) {
                    const file = draft.identityFiles[side];
                    this.identityFiles[side] = file || null;
                    this.identityPreviews[side] = file ? URL.createObjectURL(file) : '';
                }
                this.editor = { open: true, mode: 'create' };
                this.draftRestoredAt = new Date(draft.savedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
                return true;
            },
            startFreshCreate() {
                const room = this.activeRooms.find(x => x.id === this.form.roomId) || null;
                const day = { key: this.selectedDayKey };
                this.discardCreateDraft();
                this.openCreate(room, day, { fresh: true });
            },
            canEditBooking(booking) {
                return this.canManage && booking && Number(booking.type) !== 1 && ![4, 5, 6].includes(booking.status);
            },
            validateForm() {
                if (!this.form.roomId) return 'Vui lòng chọn phòng.';
                if (this.selectedRoom?.isBookingLocked && (this.editor.mode === 'create' || this.form.roomId !== this.selectedBooking?.roomId)) return 'Phòng đang tạm ngừng nhận đặt phòng.';
                if (this.editor.mode === 'create' && this.form.rateId) {
                    if (this.rateSuggestions.loading) return 'Đang cập nhật giờ trống. Vui lòng chờ một chút.';
                    const suggestion = this.rateSuggestions.scope === `${this.form.roomId}:${this.selectedDayKey}`
                        ? this.rateSuggestions.rates.find(x => x.rateId === this.form.rateId) : null;
                    if (suggestion && !suggestion.suggestedStartUtc) return 'Khung này không còn khoảng trống phù hợp. Chọn khung khác hoặc tùy chỉnh giờ.';
                }
                if (!this.form.customerName.trim()) return 'Vui lòng nhập tên khách.';
                if (!this.form.customerPhone.trim()) return 'Vui lòng nhập số điện thoại.';
                if (this.form.customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.form.customerEmail)) return 'Email khách không hợp lệ.';
                if (!Number.isInteger(Number(this.form.guestCount)) || Number(this.form.guestCount) < 1 || Number(this.form.guestCount) > Number(this.selectedRoom?.capacity || 1)) return `Phòng này tối đa ${this.selectedRoom?.capacity || 1} khách.`;
                if (!this.form.checkInLocal || !this.form.checkOutLocal) return 'Vui lòng nhập giờ nhận/trả phòng.';
                if (new Date(`${this.form.checkOutLocal}${utcOffset}`) <= new Date(`${this.form.checkInLocal}${utcOffset}`)) return 'Giờ trả phòng phải sau giờ nhận phòng.';
                const initialPayment = Number(this.form.initialPaymentAmount || 0);
                if (!Number.isFinite(initialPayment) || initialPayment < 0) return 'Số tiền khách đã thanh toán không được âm.';
                if (initialPayment > this.paymentLimit) return 'Số tiền thu thêm không được lớn hơn số tiền còn lại.';
                return null;
            },
            openQuickBlock() {
                if (root.dataset.canLockRooms !== 'true' || this.editor.mode !== 'create') return;
                const slot = this.selectedLockSlot?.roomId === this.form.roomId && (!this.form.rateId || this.selectedLockSlot.rateId === this.form.rateId) ? this.selectedLockSlot : null;
                this.quickBlock = { open: true, scope: 'slot', requestKey:window.crypto?.randomUUID?.(), roomId: this.form.roomId, start: slot?.startUtc || `${this.form.checkInLocal}${utcOffset}`,
                    end: slot?.endUtc || `${this.form.checkOutLocal}${utcOffset}`, reason: '', error: '', conflicts: [], acknowledged: false };
                this.quickBlock.error = this.quickBlockSlotError();
            },
            quickBlockSlotError() {
                const start = new Date(this.quickBlock.start), end = new Date(this.quickBlock.end);
                if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start)
                    return 'Khung đang chọn không có thời gian hợp lệ. Vui lòng chọn lại khung trên lịch.';
                if (end.getTime() <= Date.now())
                    return 'Khung đang chọn đã kết thúc. Vui lòng chọn khung chưa kết thúc trên lịch hoặc chọn “Khóa toàn phòng” để ngừng nhận đơn từ bây giờ.';
                if (end - start > 366 * 86400000)
                    return 'Khoảng khóa tối đa 366 ngày. Vui lòng chọn lại khung trên lịch.';
                return '';
            },
            closeQuickBlock() { if (!this.saving) this.quickBlock.open = false; },
            resetQuickBlockConflicts() {
                this.quickBlock.conflicts = [];
                this.quickBlock.acknowledged = false;
                this.quickBlock.error = this.quickBlock.scope === 'slot' ? this.quickBlockSlotError() : '';
            },
            async saveQuickBlock() {
                if (this.saving) return;
                const block = this.quickBlock;
                if (!block.roomId || !block.reason.trim() || block.reason.trim().length > 500)
                    return block.error = 'Chọn phòng và nhập lý do khóa (tối đa 500 ký tự).';
                this.saving = true; block.error = '';
                try {
                    if(block.scope === 'slot') {
                        const slotError = this.quickBlockSlotError();
                        if (slotError) { block.error = slotError; return; }
                        await DeLongApi.post(`/api/admin/properties/${this.propertyId}/room-blocks/`,{requestKey:block.requestKey,roomIds:[block.roomId],reason:block.reason.trim(),start:block.start,end:block.end,repeatDaily:false,
                            acknowledgeExistingBookings:block.acknowledged,acknowledgedBookingIds:block.acknowledged?block.conflicts.map(x=>x.id):[]});
                    } else {
                        const updated = await DeLongApi.put(`/api/admin/properties/${this.propertyId}/rooms/${block.roomId}/booking-lock`, {isLocked:true,reason:block.reason.trim()});
                        const index=this.rooms.findIndex(x=>x.id===updated.id);if(index>=0)this.rooms.splice(index,1,updated);
                    }
                    block.open = false; this.editor.open = false;
                    document.dispatchEvent(new CustomEvent('delong:operations-change', { detail: { propertyId: this.propertyId, roomId: block.roomId } }));
                    this.notify(block.scope==='slot'?'Đã khóa khung đang chọn.':'Đã khóa toàn phòng đến khi mở lại.', 'success');
                } catch (error) {
                    block.error = error.message || 'Không thể khóa phòng.';
                    block.conflicts=error.problem?.conflicts||[];block.acknowledged=false;
                } finally { this.saving = false; }
            },
            async saveBooking() {
                if (this.saving) return;
                this.syncDefaultPayment();
                const validation = this.validateForm();
                if (validation) return this.notify(validation, 'error');
                this.saving = true;
                this.saveError = '';
                try {
                    const selectedRate = this.selectedRoomRates.find(x => x.id === this.form.rateId) || null;
                    const isNightly = Number(selectedRate?.type) === 2;
                    const nightCount = isNightly ? Math.round((parseDateKey(this.form.checkOutLocal.slice(0, 10)) - parseDateKey(this.form.checkInLocal.slice(0, 10))) / 86400000) : null;
                    if (isNightly && nightCount < 1) throw new Error('Ngày trả phòng phải sau ngày nhận phòng.');
                    const common = {
                        roomId: this.form.roomId,
                        customerName: this.form.customerName,
                        customerPhone: this.form.customerPhone,
                        type: isNightly ? 1 : 0,
                        roomRateId: selectedRate?.id || null,
                        rateName: selectedRate?.name || null,
                        unitPrice: selectedRate ? Number(selectedRate.price || 0) : null,
                        nightCount,
                        checkIn: `${this.form.checkInLocal}${utcOffset}`,
                        checkOut: `${this.form.checkOutLocal}${utcOffset}`,
                        roomAmount: Number(this.form.roomAmount || 0),
                        extraAmount: Number(this.form.extraAmount || 0),
                        discountAmount: Number(this.form.discountAmount || 0),
                        source: this.form.source || null,
                        note: this.form.note || null,
                        updateDisplayColor: true, displayColor: this.form.displayColor || null
                    };

                    let booking;
                    if (this.editor.mode === 'edit') {
                        booking = await DeLongApi.put(
                            `/api/admin/properties/${this.propertyId}/bookings/${this.selectedBooking.id}`,
                            { ...common, customerId: this.form.customerId });
                        const index = this.bookings.findIndex(x => x.id === booking.id);
                        if (index >= 0) this.bookings.splice(index, 1, booking);
                        this.selectedBooking = booking;
                        this.notify(`Đã cập nhật ${booking.code}.`, 'success');
                    } else {
                        booking = await DeLongApi.post(
                            `/api/admin/properties/${this.propertyId}/bookings`,
                            { ...common, customerId: null, status: Number(this.form.status) });
                        this.bookings.push(booking);
                        this.discardCreateDraft();
                    }
                    const initialPayment = Number(this.form.initialPaymentAmount || 0);
                    if (initialPayment > 0) {
                        try {
                            booking = await this.recordReceipt(booking, initialPayment, Number(this.form.initialPaymentMethod), () => { this.form.initialPaymentAmount = 0; });
                            this.notify(`Đã lưu ${booking.code} và ghi nhận ${this.money(initialPayment)}.`, 'success');
                        } catch (paymentError) {
                            this.notify(`Đã lưu ${booking.code}, nhưng chưa xác nhận được khoản thu: ${paymentError.message || 'lỗi thanh toán'}. Kiểm tra lịch sử thanh toán trước khi nhập lại.`, 'error');
                            if (await this.finishGuestDetails(booking)) this.editor.open = false;
                            return;
                        }
                    } else if (this.editor.mode === 'create') {
                        this.notify(`Đã tạo ${booking.code}.`, 'success');
                    }
                    if (await this.finishGuestDetails(booking)) this.editor.open = false;
                } catch (error) {
                    // Keep the reason inside the form next to the save button: the toast alone covers
                    // the button for a few seconds and is easy to miss, so staff thought it was saved.
                    this.saveError = error.message || 'Không thể lưu lượt đặt.';
                    this.notify(this.saveError, 'error');
                } finally {
                    this.saving = false;
                }
            },
            async recordReceipt(booking, amount, method, onRecorded) {
                await DeLongApi.post(`/api/admin/properties/${this.propertyId}/bookings/${booking.id}/payments`, {
                    type: 0, method, amount, occurredAt: null, reference: null,
                    note: 'Ghi nhận khoản thu từ lịch phòng.'
                });
                onRecorded();
                document.dispatchEvent(new CustomEvent('delong:operations-change', { detail: { propertyId: this.propertyId, roomId: booking.roomId } }));
                const updated = await DeLongApi.get(`/api/admin/properties/${this.propertyId}/bookings/${booking.id}`);
                const index = this.bookings.findIndex(x => x.id === booking.id);
                if (index >= 0) this.bookings.splice(index, 1, updated);
                this.selectedBooking = updated;
                return updated;
            },
            async saveAdditionalPayment() {
                if (this.saving || !this.canManage || !this.selectedBooking || [5, 6].includes(Number(this.selectedBooking.status))) return;
                const amount = Number(this.additionalPayment.amount);
                if (!Number.isFinite(amount) || amount <= 0 || amount > Number(this.selectedBooking.balanceAmount))
                    return this.notify('Nhập khoản thu lớn hơn 0 và không vượt quá số tiền còn lại.', 'error');
                this.saving = true;
                try {
                    await this.recordReceipt(this.selectedBooking, amount, Number(this.additionalPayment.method), () => { this.additionalPayment.amount = 0; });
                    this.notify(`Đã ghi nhận ${this.money(amount)}.`, 'success');
                } catch (error) {
                    this.notify(`Chưa xác nhận được khoản thu: ${error.message || 'lỗi thanh toán'}. Kiểm tra lịch sử thanh toán trước khi nhập lại.`, 'error');
                } finally { this.saving = false; }
            },
            resetGuestEditor() {
                for (const side of ['front', 'back']) {
                    if (this.identityPreviews[side]) URL.revokeObjectURL(this.identityPreviews[side]);
                }
                this.identityFiles = { front: null, back: null };
                this.identityPreviews = { front: '', back: '' };
                this.guestDetails = { loading: false, error: '', customerEmail: '', guestCount: 1, documents: [] };
            },
            async loadGuestDetails(bookingId, editing = false) {
                this.resetGuestEditor();
                this.guestDetails.loading = true;
                try {
                    const details = await DeLongApi.get(`/api/admin/properties/${this.propertyId}/bookings/${bookingId}/guest-details`);
                    this.guestDetails = { ...details, loading: false, error: '', documents: Array.isArray(details.documents) ? details.documents : [] };
                } catch (error) {
                    this.guestDetails = { loading: false, error: error.message || 'Không thể tải dữ liệu khách.', customerEmail: '', guestCount: 1, documents: [] };
                    if (editing) this.notify(this.guestDetails.error, 'error');
                }
            },
            hasIdentity(side) {
                return this.guestDetails.documents.some(document => document.side === side);
            },
            identityUrl(bookingId, side) {
                return `/api/admin/properties/${this.propertyId}/bookings/${bookingId}/identity-documents/${side}`;
            },
            identityPreview(side) {
                if (this.identityPreviews[side]) return this.identityPreviews[side];
                if (this.selectedBooking?.id && this.hasIdentity(side)) return this.identityUrl(this.selectedBooking.id, side);
                return '';
            },
            selectIdentity(side, event) {
                const file = event.target.files?.[0] || null;
                if (file && file.size > 60 * 1024 * 1024) {
                    event.target.value = '';
                    return this.notify('Mỗi ảnh CCCD tối đa 60 MB.', 'error');
                }
                if (this.identityPreviews[side]) URL.revokeObjectURL(this.identityPreviews[side]);
                this.identityFiles[side] = file;
                this.identityPreviews[side] = file ? URL.createObjectURL(file) : '';
            },
            async saveGuestDetails(booking) {
                await DeLongApi.put(`/api/admin/properties/${this.propertyId}/bookings/${booking.id}/guest-details`, {
                    customerEmail: this.form.customerEmail || null,
                    guestCount: Number(this.form.guestCount || 1)
                });
                for (const side of ['front', 'back']) {
                    const file = this.identityFiles[side];
                    if (!file) continue;
                    const upload = () => {
                        const data = new FormData();
                        data.append('file', file, file.name || `${side}.jpg`);
                        return DeLongApi.postForm(this.identityUrl(booking.id, side), data);
                    };
                    try { await upload(); }
                    catch (error) {
                        // One quiet retry for a dropped mobile connection; a rejected image fails the same way twice.
                        if (error?.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) throw error;
                        await new Promise(resolve => setTimeout(resolve, 2000));
                        await upload();
                    }
                    // Uploaded: a later retry only sends the side that is still missing.
                    if (this.identityPreviews[side]) URL.revokeObjectURL(this.identityPreviews[side]);
                    this.identityFiles[side] = null;
                    this.identityPreviews[side] = '';
                    if (!this.hasIdentity(side)) this.guestDetails.documents.push({ side });
                }
            },
            // The booking already exists when guest details/CCCD are sent. If that step fails, keep the
            // chosen photos and turn the form into "Sửa lượt đặt" of the new booking, so staff can press
            // save again instead of closing the form and losing the CCCD (bookings BKPSDKVJYY, BKA9AZULJA).
            async finishGuestDetails(booking) {
                try {
                    await this.saveGuestDetails(booking);
                    return true;
                } catch (error) {
                    if (this.editor.mode === 'create') {
                        this.selectedBooking = booking;
                        this.form.customerId = booking.customerId || null;
                        this.form.initialPaymentAmount = 0;
                        this.editor = { open: true, mode: 'edit' };
                    }
                    this.notify(`Đã lưu ${booking.code}, nhưng chưa lưu được ảnh CCCD/thông tin khách: ${error.message || 'lỗi kết nối'}. Ảnh vẫn còn trong form, bấm "Lưu thay đổi" để gửi lại.`, 'error');
                    return false;
                }
            },
            nextActions(booking) {
                if (!booking) return [];
                if (booking.status === 0) return [
                    { status: 2, label: 'Nhận đặt phòng', className: 'btn-primary' },
                    { status: 5, label: 'Hủy', className: 'btn-danger' }
                ];
                if (booking.status === 1) return [
                    { status: 5, label: 'Hủy', className: 'btn-danger' }
                ];
                if (booking.status === 2) return [
                    { status: 6, label: 'Không đến', className: 'btn-light' },
                    { status: 5, label: 'Hủy', className: 'btn-danger' }
                ];
                if (booking.status === 5) return [
                    { status: 0, label: 'Khôi phục yêu cầu', className: 'btn-light' }
                ];
                if (booking.status === 6) return [
                    { status: 2, label: 'Khôi phục đặt phòng', className: 'btn-light' }
                ];
                return [];
            },
            requestStatusChange(action) {
                if (!action || !this.selectedBooking) return;
                if (![5, 6].includes(Number(action.status))) {
                    this.changeStatus(action.status);
                    return;
                }

                const cancelling = Number(action.status) === 5;
                if (cancelling) {
                    this.openCancelDialog();
                    return;
                }
                this.statusConfirm = {
                    open: true,
                    action,
                    title: cancelling ? 'Hủy lượt đặt này?' : 'Đánh dấu khách không đến?',
                    message: cancelling
                        ? 'Lượt đặt sẽ chuyển sang Đã hủy và không còn giữ chỗ trên lịch.'
                        : 'Lượt đặt sẽ chuyển sang Không đến và phòng được giải phóng trên lịch.',
                    confirmLabel: cancelling ? 'Xác nhận hủy lượt đặt' : 'Xác nhận không đến'
                };
            },
            closeStatusConfirm() {
                if (this.saving) return;
                this.statusConfirm = { open: false, action: null, title: '', message: '', confirmLabel: '' };
            },
            async confirmStatusChange() {
                const status = this.statusConfirm.action?.status;
                if (status === undefined || status === null) return;
                await this.changeStatus(status);
            },
            async changeStatus(status, extraBody) {
                if (!this.selectedBooking) return false;
                this.saving = true;
                try {
                    const updated = await DeLongApi.post(`/api/admin/properties/${this.propertyId}/bookings/${this.selectedBooking.id}/status`, { status, ...(extraBody || {}) });
                    const index = this.bookings.findIndex(x => x.id === updated.id);
                    if (index >= 0) this.bookings.splice(index, 1, updated);
                    this.selectedBooking = updated;
                    this.statusConfirm = { open: false, action: null, title: '', message: '', confirmLabel: '' };
                    this.notify(`Đã chuyển sang ${this.statusText(updated.status)}.`, 'success');
                    return true;
                } catch (error) {
                    const message = error.message || 'Không thể đổi trạng thái lượt đặt.';
                    this.reportCancelError?.(message);
                    this.notify(message, 'error');
                    return false;
                } finally {
                    this.saving = false;
                }
            },
            notify(message, type) {
                if (this.toast.timer) clearTimeout(this.toast.timer);
                const timer = setTimeout(() => { this.toast.show = false; }, type === 'error' || type === 'warning' ? 5200 : 3500);
                this.toast = { show: true, message, type, timer };
            }
        },
        created() {
            this.form = this.emptyForm();
        },
        mounted() {
            dateRangePicker = window.DeLongCalendarRangePicker?.create(this.$refs.dateRangePicker, {
                startDate: this.startDate,
                endDate: addDays(this.startDate, this.rangeDays - 1),
                maxDays: 31,
                onApply: range => this.openCalendarRange(range.from, range.to),
                onError: message => this.notify(message, 'error')
            });
        },
        beforeUnmount() {
            dateRangePicker?.destroy();
            dateRangePicker = null;
        }
    });
    const calendarVm = calendarApp.mixin(window.DeLongBookingHistory).mixin(window.DeLongBookingCancel || {}).mixin(window.DeLongRoomBookingLock).mixin(window.DeLongCustomerAutocomplete).mixin(window.DeLongMoneyInput || {}).mount(root);
    root.__delongCalendarVm = calendarVm;
})();
