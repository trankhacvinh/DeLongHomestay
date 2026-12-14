(function () {
    const root = document.getElementById('public-booking-page');
    if (!root) return;

    const initial = JSON.parse(document.getElementById('public-booking-data')?.textContent || '{}');
    const { createApp } = Vue;

    function querySlotSelection() {
        const query = new URLSearchParams(window.location.search);
        return (query.get('slots') || '').split(',').map(value => {
            const separator = value.lastIndexOf(':');
            const stayDate = separator > 0 ? value.slice(0, separator) : '';
            const rateId = separator > 0 ? value.slice(separator + 1) : '';
            return /^\d{4}-\d{2}-\d{2}$/.test(stayDate) && /^[0-9a-f-]{36}$/i.test(rateId)
                ? { stayDate, rateId }
                : null;
        }).filter(Boolean);
    }

    const querySlots = querySlotSelection();
    const initialSlots = Array.isArray(initial.initialSlots) && initial.initialSlots.length
        ? initial.initialSlots
        : querySlots;

    function parseIsoDate(value) {
        if (!value) return null;
        const [year, month, day] = value.split('-').map(Number);
        if (!year || !month || !day) return null;
        return new Date(year, month - 1, day);
    }

    function isoDate(value) {
        return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    }

    function addDays(value, amount) {
        const date = parseIsoDate(value);
        if (!date) return value;
        date.setDate(date.getDate() + amount);
        return isoDate(date);
    }

    createApp({
        data() {
            const today = initial.today || initial.date;
            const arrival = initial.date || today;
            return {
                propertyName: initial.propertyName || 'Cơ sở',
                siteSlug: initial.siteSlug || '',
                scopePrefix: initial.scopePrefix || '',
                bookingType: 0,
                embeddedSlotSelection: initial.embeddedSlotSelection === true || querySlots.length > 0,
                selectedSlots: initialSlots,
                effectiveCheckIn: initial.effectiveCheckIn || null,
                effectiveCheckOut: initial.effectiveCheckOut || null,
                scheduleNote: initial.scheduleNote || '',
                stayExtension: initial.stayExtension || null,
                today,
                date: arrival,
                checkInDate: arrival,
                checkOutDate: addDays(arrival, 1),
                rooms: initial.rooms || [],
                stayRooms: [],
                roomMedia: {},
                roomPreviewCache: {},
                roomPreview: { open: false, loading: false, error: '', data: null },
                selectedRoomId: initial.initialRoomId || null,
                selectedRateId: initial.initialRateId || null,
                loading: false,
                submitting: false,
                availabilityError: '',
                errorMessage: '',
                bookingConflictMessage: '',
                fieldErrors: { customerName: '', customerPhone: '' },
                deepLinkedRoom: !!initial.initialRoomId,
                deepLinkedRate: !!initial.initialRateId,
                form: {
                    customerName: '',
                    customerPhone: '',
                    voucherCode: initial.initialVoucherCode || '',
                    note: '',
                    website: ''
                },
                voucher: { loading: false, error: '', result: null }
            };
        },
        computed: {
            roomList() {
                return this.bookingType === 0 ? this.rooms : this.stayRooms;
            },
            selectedRoom() {
                return this.roomList.find(x => x.id === this.selectedRoomId) || null;
            },
            selectedRate() {
                if (!this.selectedRoom) return null;
                if (this.bookingType === 1) return this.selectedRoom.nightlyRate || null;
                return this.timeSlotRates(this.selectedRoom).find(x => x.id === this.selectedRateId) || null;
            },
            stayNights() {
                if (this.selectedRoom?.nights) return Number(this.selectedRoom.nights);
                const arrival = parseIsoDate(this.checkInDate);
                const departure = parseIsoDate(this.checkOutDate);
                if (!arrival || !departure) return 0;
                return Math.max(0, Math.round((departure - arrival) / 86400000));
            },
            minimumCheckOut() {
                return addDays(this.checkInDate || this.today, 1);
            },
            selectableRoomCount() {
                return this.roomList.filter(room => this.roomSelectable(room)).length;
            },
            bookingStep() {
                if (this.loading) return 1;
                if (this.selectedRate) return 4;
                if (this.selectedRoom) return 3;
                return 2;
            },
            canSubmit() {
                const roomReady = !!this.selectedRoom && (this.bookingType === 0 ? !!this.selectedRate?.available : this.selectedRoom.available === true);
                const phoneDigits = this.form.customerPhone.replace(/\D/g, '').length;
                return roomReady && !!this.selectedRate && this.form.customerName.trim().length >= 2 && phoneDigits >= 8;
            },
            bookingTotalText() {
                if (!this.selectedRoom || !this.selectedRate) return '';
                return this.money(this.voucherRoomTotal);
            },
            roomAmountBeforeVoucher() {
                if (!this.selectedRoom || !this.selectedRate) return 0;
                return this.bookingType === 0 ? this.selectedSlotsTotal : Number(this.selectedRoom.totalAmount || 0);
            },
            voucherRoomTotal() {
                return this.voucher.result
                    ? Number(this.voucher.result.totalAfterDiscount || 0) + this.stayExtensionFee
                    : this.roomAmountBeforeVoucher + this.stayExtensionFee;
            },
            // Early check-in / late checkout fee is a fixed surcharge, outside the voucher discount.
            stayExtensionFee() {
                return this.bookingType === 0 && this.embeddedSlotSelection && this.stayExtension
                    ? Math.max(0, Number(this.stayExtension.fee || 0))
                    : 0;
            },
            selectedSlotDetails() {
                if (!this.embeddedSlotSelection || !this.selectedRoom) return [];
                const rates = this.timeSlotRates(this.selectedRoom);
                return this.selectedSlots
                    .map(item => ({ ...item, rate: rates.find(rate => rate.id === item.rateId) }))
                    .filter(item => item.rate)
                    .sort((left, right) => `${left.stayDate}T${left.rate.startTime}`.localeCompare(`${right.stayDate}T${right.rate.startTime}`));
            },
            embeddedSlotCountText() {
                const count = this.selectedSlotDetails.length;
                return `${count} khung giờ`;
            },
            embeddedSelectionHasOvernight() {
                return this.selectedSlotDetails.some(item => Number(item.rate.type) === 1 || item.rate.endTime <= item.rate.startTime);
            },
            // Display only: "Từ 14:30 ngày 09/11 đến 17:30 ngày 09/11".
            embeddedSelectionRangeText() {
                const pad = value => String(value).padStart(2, '0');
                const phrase = (time, date) => `${time} ngày ${date}`;
                const range = (from, to) => `Từ ${from} đến ${to}`;
                if (this.effectiveCheckIn && this.effectiveCheckOut) {
                    const options = { timeZone: initial.timeZoneId || 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
                    const formatter = new Intl.DateTimeFormat('en-GB', options);
                    const format = value => {
                        const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map(part => [part.type, part.value]));
                        return phrase(`${pad(parts.hour)}:${pad(parts.minute)}`, `${parts.day}/${parts.month}`);
                    };
                    return range(format(this.effectiveCheckIn), format(this.effectiveCheckOut));
                }
                if (!this.selectedSlotDetails.length) return '';
                const first = this.selectedSlotDetails[0];
                const last = this.selectedSlotDetails[this.selectedSlotDetails.length - 1];
                const lastIsOvernight = Number(last.rate.type) === 1 || last.rate.endTime <= last.rate.startTime;
                const endDate = lastIsOvernight ? addDays(last.stayDate, 1) : last.stayDate;
                const dayMonth = value => { const [, month, day] = String(value).split('-'); return `${day}/${month}`; };
                return range(phrase(first.rate.startTime, dayMonth(first.stayDate)), phrase(last.rate.endTime, dayMonth(endDate)));
            },
            selectedSlotsTotal() {
                if (!this.embeddedSlotSelection || !this.selectedSlots.length || !this.selectedRoom) return Number(this.selectedRate?.price || 0);
                if (Number.isFinite(Number(initial.embeddedPricingTotal)) && initial.embeddedPricingTotal !== null)
                    return Number(initial.embeddedPricingTotal);
                const rates = this.timeSlotRates(this.selectedRoom);
                const selected = this.selectedSlots.map(item => ({ ...item, rate: rates.find(x => x.id === item.rateId) })).filter(x => x.rate);
                const slotsPerDay = rates.length;
                let total = 0;
                const fullDates = new Set();
                if (this.selectedRoom.fullDayPricingEnabled && Number(this.selectedRoom.fullDayPrice || 0) > 0) {
                    [...new Set(selected.map(x => x.stayDate))].forEach(date => {
                        if (selected.filter(x => x.stayDate === date).length === slotsPerDay) fullDates.add(date);
                    });
                }
                total += fullDates.size * Number(this.selectedRoom.fullDayPrice || 0);
                const remaining = selected.filter(x => !fullDates.has(x.stayDate));
                let remainingTotal = remaining.reduce((sum, x) => sum + Number(x.rate.price || 0), 0);
                const tiers = initial.bookingPolicy?.multiSlotDiscountTiers || [];
                const tier = tiers.filter(x => Number(x.minimumSlots) <= remaining.length).sort((a, b) => Number(b.minimumSlots) - Number(a.minimumSlots))[0];
                if (tier) remainingTotal *= (100 - Number(tier.discountPercent || 0)) / 100;
                return Math.round(total + remainingTotal);
            },
            dateText() {
                return this.stayDateText(this.date);
            }
        },
        async mounted() {
            document.addEventListener('keydown', this.handleBookingModalKeydown);
            await Promise.all([this.loadRoomMedia(), this.loadAvailability()]);
            if (!this.selectedRoomId && this.rooms.length) {
                const first = this.rooms.find(x => this.availableCount(x) > 0) || this.rooms[0];
                if (first) this.chooseRoom(first);
            } else if (this.selectedRoom && !this.selectedRateId) {
                this.selectedRateId = this.timeSlotRates(this.selectedRoom).find(x => x.available)?.id || null;
            }
            await this.$nextTick();
            if (window.matchMedia('(max-width: 820px)').matches && this.deepLinkedRoom) {
                const target = document.getElementById(this.deepLinkedRate && this.selectedRate ? 'booking-contact-step' : 'booking-rate-step');
                // window.scrollTo, not scrollIntoView: inside the calendar's prewarmed booking iframe, iOS Safari
                // also scrolls the parent page, so the calendar jumped down right after the guest tapped a slot.
                if (target) window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY, behavior: 'smooth' });
            }
        },
        beforeUnmount() {
            document.removeEventListener('keydown', this.handleBookingModalKeydown);
            document.documentElement.classList.remove('booking-room-modal-open');
        },
        methods: {
            apiUrl(path, params = {}) {
                const query = new URLSearchParams(params);
                if (this.siteSlug) query.set('siteSlug', this.siteSlug);
                const suffix = query.toString();
                return suffix ? `${path}?${suffix}` : path;
            },
            money(value) {
                return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value || 0);
            },
            stayDateText(value) {
                const date = parseIsoDate(value);
                if (!date) return '';
                return new Intl.DateTimeFormat('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
            },
            shortDateText(value) {
                const date = parseIsoDate(value);
                if (!date) return '';
                return new Intl.DateTimeFormat('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
            },
            roomImage(room) {
                return room?.id ? this.roomMedia[room.id] || null : null;
            },
            roomImageCount(room) {
                return Number(this.roomImage(room)?.imageCount || 0);
            },
            roomDetailUrl(roomOrDetail) {
                const slug = roomOrDetail?.slug || this.roomImage(roomOrDetail)?.slug || roomOrDetail?.code || '';
                return slug ? `${this.scopePrefix}/rooms/${encodeURIComponent(slug)}` : `${this.scopePrefix}/rooms`;
            },
            async loadRoomMedia() {
                try {
                    const items = await DeLongApi.get(this.apiUrl('/api/public/room-media'));
                    this.roomMedia = Object.fromEntries((items || []).map(item => [item.roomId, item]));
                } catch {
                    this.roomMedia = {};
                }
            },
            async fetchRoomPreview(room) {
                if (!room?.id) throw new Error('Không tìm thấy phòng.');
                if (this.roomPreviewCache[room.id]) return this.roomPreviewCache[room.id];
                const media = this.roomImage(room);
                const slug = media?.slug || room.code;
                if (!slug) throw new Error('Phòng chưa có đường dẫn public.');
                const detail = await DeLongApi.get(this.apiUrl(`/api/public/room-preview/${encodeURIComponent(slug)}`));
                this.roomPreviewCache[room.id] = detail;
                return detail;
            },
            syncBookingModalLock() {
                document.documentElement.classList.toggle('booking-room-modal-open', this.roomPreview.open);
            },
            async openRoomPreview(room) {
                if (!room) return;
                this.roomPreview = { open: true, loading: true, error: '', data: null };
                this.syncBookingModalLock();
                try {
                    this.roomPreview.data = await this.fetchRoomPreview(room);
                } catch (error) {
                    this.roomPreview.error = error.message || 'Không thể tải chi tiết phòng.';
                } finally {
                    this.roomPreview.loading = false;
                }
            },
            closeRoomPreview() {
                this.roomPreview.open = false;
                this.syncBookingModalLock();
            },
            // One shared photo sheet (room-photo-viewer.js) for every "Xem ảnh" on this page.
            // From the room list it also offers "Chọn phòng này", so guests pick without scrolling back.
            openRoomGallery(room) {
                if (!room?.id) return;
                const trigger = document.activeElement;
                const load = window.DeLongRoomPhotos ? Promise.resolve(window.DeLongRoomPhotos) : window.DeLongRoomPhotosLoad?.();
                if (!load) return;
                const listed = this.roomList.some(item => item.id === room.id);
                const canChoose = listed && !this.embeddedSlotSelection && this.selectedRoomId !== room.id;
                load.then(photos => photos.open(this.apiUrl(`/api/public/rooms/${encodeURIComponent(room.id)}/photos`), trigger, {
                    title: room.name,
                    subtitle: this.propertyName,
                    onChoose: canChoose ? () => this.chooseRoom(room) : null,
                    chooseDisabled: canChoose && !this.roomSelectable(room) ? (this.bookingType === 0 ? 'Phòng đã hết khung phù hợp' : 'Phòng đã có khách trong khoảng này') : ''
                })).catch(() => {});
            },
            openGalleryFromPreview() {
                const room = this.selectedRoom;
                this.closeRoomPreview();
                if (room) this.openRoomGallery(room);
            },
            handleBookingModalKeydown(event) {
                if (event.key === 'Escape') {
                    if (this.roomPreview.open) this.closeRoomPreview();
                }
            },
            timeSlotRates(room) {
                return (room?.rates || []).filter(x => Number(x.type) !== 2);
            },
            availableCount(room) {
                return this.timeSlotRates(room).filter(x => x.available).length;
            },
            roomSelectable(room) {
                if (room?.isBookingLocked) return false;
                return this.bookingType === 0 ? this.availableCount(room) > 0 : room?.available === true;
            },
            async switchMode(type) {
                if (this.bookingType === type) return;
                this.bookingType = type;
                this.selectedRoomId = null;
                this.selectedRateId = null;
                this.availabilityError = '';
                this.errorMessage = '';
                this.bookingConflictMessage = '';
                this.clearVoucher();
                if (type === 1) {
                    if (!this.checkInDate) this.checkInDate = this.date || this.today;
                    if (!this.checkOutDate || this.checkOutDate <= this.checkInDate) this.checkOutDate = addDays(this.checkInDate, 1);
                    await this.loadStayAvailability();
                } else {
                    await this.loadAvailability();
                    const first = this.rooms.find(x => this.availableCount(x) > 0) || null;
                    if (first) this.chooseRoom(first);
                }
            },
            chooseRoom(room) {
                if (!this.roomSelectable(room)) return;
                this.bookingConflictMessage = '';
                this.selectedRoomId = room.id;
                this.clearVoucher();
                if (this.bookingType === 1) {
                    this.selectedRateId = room.nightlyRate?.id || null;
                } else {
                    const rates = this.timeSlotRates(room);
                    const currentStillValid = rates.some(x => x.id === this.selectedRateId && x.available);
                    if (!currentStillValid) this.selectedRateId = rates.find(x => x.available)?.id || null;
                }
                this.errorMessage = '';
            },
            chooseRate(rate) {
                if (!rate?.available) return;
                this.bookingConflictMessage = '';
                this.errorMessage = '';
                this.selectedRateId = rate.id;
                this.clearVoucher();
            },
            async loadAvailability() {
                if (!this.date || this.bookingType !== 0) return;
                this.loading = true;
                this.availabilityError = '';
                this.errorMessage = '';
                this.bookingConflictMessage = '';
                try {
                    const data = await DeLongApi.get(this.apiUrl('/api/public/availability', { date: this.date }));
                    this.rooms = data.rooms || [];
                    if (this.selectedRoomId) {
                        const room = this.rooms.find(x => x.id === this.selectedRoomId);
                        if (!room || this.availableCount(room) === 0) {
                            this.selectedRoomId = null;
                            this.selectedRateId = null;
                        } else if (!this.timeSlotRates(room).some(x => x.id === this.selectedRateId && x.available)) {
                            this.selectedRateId = this.timeSlotRates(room).find(x => x.available)?.id || null;
                        }
                    }
                } catch (error) {
                    this.rooms = [];
                    this.selectedRoomId = null;
                    this.selectedRateId = null;
                    this.availabilityError = error.message || 'Không thể kiểm tra phòng trống.';
                } finally {
                    this.loading = false;
                }
            },
            async stayDatesChanged() {
                if (!this.checkInDate) return;
                if (!this.checkOutDate || this.checkOutDate <= this.checkInDate) this.checkOutDate = addDays(this.checkInDate, 1);
                await this.loadStayAvailability();
            },
            async loadStayAvailability() {
                if (this.bookingType !== 1 || !this.checkInDate || !this.checkOutDate) return;
                if (this.checkOutDate <= this.checkInDate) {
                    this.errorMessage = 'Ngày trả phòng phải sau ngày nhận phòng.';
                    return;
                }
                this.loading = true;
                this.availabilityError = '';
                this.errorMessage = '';
                this.bookingConflictMessage = '';
                try {
                    const data = await DeLongApi.get(this.apiUrl('/api/public/stay-availability', { checkIn: this.checkInDate, checkOut: this.checkOutDate }));
                    this.stayRooms = data.rooms || [];
                    if (this.selectedRoomId) {
                        const room = this.stayRooms.find(x => x.id === this.selectedRoomId && x.available);
                        if (!room) {
                            this.selectedRoomId = null;
                            this.selectedRateId = null;
                        } else {
                            this.selectedRateId = room.nightlyRate?.id || null;
                        }
                    }
                    if (!this.selectedRoomId) {
                        const first = this.stayRooms.find(x => x.available);
                        if (first) this.chooseRoom(first);
                    }
                } catch (error) {
                    this.stayRooms = [];
                    this.selectedRoomId = null;
                    this.selectedRateId = null;
                    this.availabilityError = error.message || 'Không thể kiểm tra phòng trống cho khoảng lưu trú.';
                } finally {
                    this.loading = false;
                }
            },
            reloadAvailability() {
                return this.bookingType === 1 ? this.loadStayAvailability() : this.loadAvailability();
            },
            focusAvailableOptions() {
                this.bookingConflictMessage = '';
                const target = document.getElementById(this.selectedRoom ? 'booking-rate-step' : 'booking-room-step');
                target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            },
            async handleBookingConflict(roomId, rateId, message) {
                if (this.bookingType === 1) {
                    await this.loadStayAvailability();
                    this.selectedRoomId = null;
                    this.selectedRateId = null;
                } else {
                    await this.loadAvailability();
                    const room = this.rooms.find(item => item.id === roomId);
                    const rate = this.timeSlotRates(room).find(item => item.id === rateId);
                    if (rate) rate.available = false;
                    this.selectedRoomId = room ? roomId : null;
                    this.selectedRateId = null;
                }

                this.errorMessage = '';
                this.bookingConflictMessage = message || 'Phòng vừa được giữ hoặc xác nhận trong khung giờ này. Vui lòng chọn khung khác.';
                await this.$nextTick();
                document.getElementById('booking-conflict-notice')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            },
            focusDateInput() {
                const selector = this.bookingType === 1 ? 'input[v-model="checkInDate"]' : 'input[v-model="date"]';
                const input = root.querySelector(selector) || root.querySelector('input[type="date"], input[data-date-input="date"]');
                const display = input?._flatpickr?.altInput || input;
                display?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                display?.focus();
            },
            clearFieldError(field) {
                if (this.fieldErrors[field]) this.fieldErrors[field] = '';
                if (this.errorMessage) this.errorMessage = '';
                if (field === 'customerPhone' && this.voucher.result) this.clearVoucher(false);
            },
            clearVoucher(clearCode = true) {
                if (clearCode) this.form.voucherCode = '';
                this.voucher = { loading: false, error: '', result: null };
                this.$nextTick(() => document.dispatchEvent(new CustomEvent('delong:voucher-total-changed')));
            },
            async applyVoucher() {
                if (this.voucher.loading || this.bookingType !== 0) return;
                const code = String(this.form.voucherCode || '').trim();
                if (!code) {
                    this.voucher.error = 'Vui lòng nhập mã voucher.';
                    return;
                }
                if (this.form.customerPhone.replace(/\D/g, '').length < 8) {
                    this.voucher.error = 'Vui lòng nhập số điện thoại trước để kiểm tra giới hạn voucher.';
                    this.$refs.customerPhone?.focus();
                    return;
                }
                const slots = this.embeddedSlotSelection && this.selectedSlots.length
                    ? this.selectedSlots
                    : [{ stayDate: this.date, rateId: this.selectedRate?.id }];
                if (!this.selectedRoom || !this.selectedRate || slots.some(x => !x.rateId)) {
                    this.voucher.error = 'Vui lòng chọn phòng và khung giờ trước.';
                    return;
                }
                this.voucher = { loading: true, error: '', result: null };
                try {
                    const result = await DeLongApi.post(this.apiUrl('/api/public/vouchers/preview'), {
                        roomId: this.selectedRoom.id,
                        customerPhone: this.form.customerPhone,
                        slots,
                        voucherCode: code
                    });
                    this.form.voucherCode = result.voucherCode;
                    this.voucher = { loading: false, error: '', result };
                    await this.$nextTick();
                    document.dispatchEvent(new CustomEvent('delong:voucher-total-changed'));
                } catch (error) {
                    this.voucher = { loading: false, error: error.message || 'Không thể áp dụng voucher.', result: null };
                    document.dispatchEvent(new CustomEvent('delong:voucher-total-changed'));
                }
            },
            validateContact() {
                this.fieldErrors.customerName = this.form.customerName.trim().length >= 2 ? '' : 'Vui lòng nhập tên khách (ít nhất 2 ký tự).';
                this.fieldErrors.customerPhone = this.form.customerPhone.replace(/\D/g, '').length >= 8 ? '' : 'Vui lòng nhập số điện thoại hợp lệ.';
                const firstField = this.fieldErrors.customerName ? 'customerName' : (this.fieldErrors.customerPhone ? 'customerPhone' : null);
                if (firstField) {
                    this.$nextTick(() => {
                        const input = this.$refs[firstField];
                        input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        input?.focus();
                    });
                    return false;
                }
                return true;
            },
            mobilePrimaryAction() {
                if (this.canSubmit) return this.submitRequest();
                document.getElementById('booking-contact-step')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                this.validateContact();
            },
            newRequestKey() {
                if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
                return `web-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
            },
            async submitRequest() {
                if (this.submitting || !this.selectedRoom || !this.selectedRate) return;
                if (!this.validateContact()) return;
                this.submitting = true;
                this.errorMessage = '';
                this.bookingConflictMessage = '';
                if (!this.requestKey) this.requestKey = this.newRequestKey();
                const attemptedRoomId = this.selectedRoomId;
                const attemptedRateId = this.selectedRate.id;
                try {
                    const payload = {
                        type: this.bookingType,
                        roomId: this.selectedRoomId,
                        rateId: this.selectedRate.id,
                        stayDate: this.bookingType === 0 ? this.date : '',
                        slots: this.bookingType === 0 && this.embeddedSlotSelection ? this.selectedSlots : [],
                        requestedCheckInUtc: this.bookingType === 0 && this.embeddedSlotSelection && this.stayExtension ? this.stayExtension.checkInUtc : null,
                        requestedCheckOutUtc: this.bookingType === 0 && this.embeddedSlotSelection && this.stayExtension ? this.stayExtension.checkOutUtc : null,
                        checkInDate: this.bookingType === 1 ? this.checkInDate : '',
                        checkOutDate: this.bookingType === 1 ? this.checkOutDate : '',
                        customerName: this.form.customerName,
                        customerPhone: this.form.customerPhone,
                        voucherCode: this.voucher.result ? this.form.voucherCode : null,
                        note: this.form.note,
                        website: this.form.website
                    };
                    const result = await DeLongApi.post(this.apiUrl('/api/public/booking-requests'), payload, { 'Idempotency-Key': this.requestKey });
                    if (result.paymentUrl && result.paymentOrderId) {
                        localStorage.setItem('delong.pendingPay2S', JSON.stringify({ orderId: result.paymentOrderId, payUrl: result.paymentUrl, expiresAtUtc: result.holdExpiresAtUtc }));
                        if (window.top && window.top !== window)
                            window.top.location.assign(result.paymentUrl);
                        else
                            window.location.assign(result.paymentUrl);
                        return;
                    }
                    const query = new URLSearchParams({ code: result.code, room: result.roomName, amount: String(result.totalAmount) });
                    window.location.assign(`${this.scopePrefix}/booking/success?${query.toString()}`);
                } catch (error) {
                    const message = error.message || 'Không thể gửi yêu cầu lúc này.';
                    const contactField = error.problem?.code === 'customer_name_invalid' ? 'customerName'
                        : ['customer_phone_invalid', 'customer_inactive'].includes(error.problem?.code) ? 'customerPhone' : null;
                    if (contactField) {
                        this.fieldErrors[contactField] = message;
                        this.$refs[contactField]?.focus();
                    }
                    // A timeout or server failure can occur after the booking was committed.
                    if (error.status >= 400 && error.status < 500 && !error.identityUploadFailed) this.requestKey = null;
                    if (error.status === 409 && !error.identityUploadFailed) {
                        await this.handleBookingConflict(attemptedRoomId, attemptedRateId, message);
                        if (this.embeddedSlotSelection && window.parent !== window)
                            window.parent.postMessage({ type: 'delong-booking-conflict' }, window.location.origin);
                    } else {
                        this.errorMessage = message;
                    }
                } finally {
                    this.submitting = false;
                }
            }
        }
    }).mount(root);
})();
