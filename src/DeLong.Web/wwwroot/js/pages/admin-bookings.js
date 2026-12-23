(function () {
    const root = document.getElementById('bookings-page');
    if (!root) return;

    const initial = JSON.parse(document.getElementById('bookings-page-data').textContent || '{}');
    const { createApp } = Vue;
    const timeZone = initial.timeZoneId || 'Asia/Ho_Chi_Minh';
    let todayTimer = null;

    function parseDateKey(key) {
        const [year, month, day] = String(key || '').split('-').map(Number);
        return new Date(Date.UTC(year, month - 1, day));
    }

    function dayDistance(fromKey, toKey) {
        if (!fromKey || !toKey) return 0;
        return Math.round((parseDateKey(toKey) - parseDateKey(fromKey)) / 86400000);
    }

    function localDateKey(utcValue) {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(new Date(utcValue));
        const get = type => parts.find(part => part.type === type)?.value || '';
        return `${get('year')}-${get('month')}-${get('day')}`;
    }

    function zonedLocalToIso(dateKey, timeValue) {
        const [year, month, day] = String(dateKey || '').split('-').map(Number);
        const [hour, minute] = String(timeValue || '00:00').split(':').map(Number);
        const desiredWallClock = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
        let candidate = desiredWallClock;
        const formatter = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
        });

        for (let attempt = 0; attempt < 4; attempt += 1) {
            const parts = formatter.formatToParts(new Date(candidate));
            const get = type => Number(parts.find(part => part.type === type)?.value || 0);
            const actualWallClock = Date.UTC(
                get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
            const delta = desiredWallClock - actualWallClock;
            candidate += delta;
            if (Math.abs(delta) < 1000) break;
        }
        return new Date(candidate).toISOString();
    }

    createApp({
        data() {
            return {
                propertyId: initial.propertyId,
                // "Tất cả chi nhánh": bookings of several branches; each keeps its own propertyId.
                isAllScope: initial.isAllScope === true,
                properties: initial.properties || [],
                branchFilter: '',
                // Default list = bookings since this time + older ones still owing; null = everything loaded.
                loadedSinceUtc: initial.loadedSinceUtc || null,
                loadingOlder: false,
                bookings: initial.bookings || [],
                todayDateKey: localDateKey(new Date()),
                rooms: initial.rooms || [],
                canManage: window.DeLongBookingsCanManage === true,
                search: '',
                statusFilter: '',
                creationOriginFilter: '',
                debtOnly: false,
                dateFrom: '',
                dateTo: '',
                createdFrom: '',
                createdTo: '',
                sortMode: 'operations',
                selectedBooking: null,
                customerRiskForm: { note: '', isBlacklisted: false, blacklistReason: '', isBlocked: false },
                savingCustomerRisk: false,
                detail: { open: false },
                guestDetails: { loading: false, error: '', customerEmail: '', guestCount: 1, maxGuests: 1, policyAccepted: false, documents: [], checkInEmail: null },
                sendingCheckInEmail: false,
                stayEditor: { open: false },
                stayForm: { roomId: '', checkInDate: '', checkOutDate: '', unitPrice: 0, note: '' },
                payments: [],
                loadingPayments: false,
                paymentEditor: { open: false },
                pay2sEditor: { open: false, payUrl: '', amount: 0, expiresAtUtc: null, releaseAtUtc: null },
                pay2sIntent: null,
                lateResolution: { action: 'refund', note: '', roomId: '', checkInUtc: '', checkOutUtc: '' },
                paymentForm: { type: 0, method: 1, amount: 0, reference: '', note: '' },
                voidEditor: { open: false, payment: null, reason: '' },
                statusConfirm: { open: false, action: null, title: '', message: '' },
                saving: false,
                toast: { show: false, message: '', type: 'success', timer: null }
            };
        },
        computed: {
            createdTodayCount() {
                return this.bookings.filter(booking => booking.createdAtUtc &&
                    Number.isFinite(new Date(booking.createdAtUtc).getTime()) &&
                    localDateKey(booking.createdAtUtc) === this.todayDateKey).length;
            },
            filteredDebtSummary() {
                const rows = this.filteredBookings.filter(booking => ![5, 6].includes(Number(booking.status)) && Number(booking.balanceAmount || 0) > 0);
                return { count: rows.length, amount: rows.reduce((sum, booking) => sum + Number(booking.balanceAmount), 0) };
            },
            filteredBookings() {
                const q = this.search.toLowerCase();
                if (this.dateFrom && this.dateTo && this.dateFrom > this.dateTo) return [];
                if (this.createdFrom && this.createdTo && this.createdFrom > this.createdTo) return [];
                const rows = this.bookings.filter(booking => {
                    if (this.branchFilter && booking.propertyId !== this.branchFilter) return false;
                    if (this.creationOriginFilter !== '' && Number(booking.creationOrigin ?? 0) !== Number(this.creationOriginFilter)) return false;
                    if (this.debtOnly && ([5, 6].includes(Number(booking.status)) || Number(booking.balanceAmount || 0) <= 0)) return false;
                    if (this.createdFrom || this.createdTo) {
                        if (!booking.createdAtUtc || !Number.isFinite(new Date(booking.createdAtUtc).getTime())) return false;
                        const createdDate = localDateKey(booking.createdAtUtc);
                        if (this.createdFrom && createdDate < this.createdFrom) return false;
                        if (this.createdTo && createdDate > this.createdTo) return false;
                    }
                    if (this.dateFrom || this.dateTo) {
                        const date = localDateKey(booking.checkInUtc);
                        if (this.dateFrom && date < this.dateFrom) return false;
                        if (this.dateTo && date > this.dateTo) return false;
                    }
                    if (this.statusFilter !== '' && String(booking.status) !== this.statusFilter) return false;
                    if (!q) return true;
                    return [booking.code, booking.customerName, booking.customerPhone, booking.roomName, booking.roomCode]
                        .some(value => String(value || '').toLowerCase().includes(q));
                });

                const timestamp = value => new Date(value || 0).getTime();
                const activeStatuses = new Set([0, 1, 2, 3]);
                return rows.slice().sort((a, b) => {
                    if (this.sortMode === 'debt-desc') return Math.max(0, Number(b.balanceAmount || 0)) - Math.max(0, Number(a.balanceAmount || 0));
                    if (this.sortMode === 'checkin-asc') return timestamp(a.checkInUtc) - timestamp(b.checkInUtc);
                    if (this.sortMode === 'checkin-desc') return timestamp(b.checkInUtc) - timestamp(a.checkInUtc);
                    if (this.sortMode === 'created-desc') return timestamp(b.createdAtUtc) - timestamp(a.createdAtUtc);

                    const aActive = activeStatuses.has(Number(a.status));
                    const bActive = activeStatuses.has(Number(b.status));
                    if (aActive !== bActive) return aActive ? -1 : 1;
                    if (aActive) return timestamp(a.checkInUtc) - timestamp(b.checkInUtc);
                    return timestamp(b.checkInUtc) - timestamp(a.checkInUtc);
                });
            },
            editableStayRooms() {
                const branch = this.selectedBooking?.propertyId;
                return this.rooms
                    .filter(room => !branch || !room.propertyId || room.propertyId === branch)
                    .filter(room => room.isActive || room.id === this.selectedBooking?.roomId)
                    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
            },
            selectedStayRoom() {
                return this.rooms.find(room => room.id === this.stayForm.roomId) || null;
            },
            selectedStayRate() {
                return this.roomNightlyRate(this.selectedStayRoom);
            },
            stayNightCount() {
                return dayDistance(this.stayForm.checkInDate, this.stayForm.checkOutDate);
            },
            stayRoomAmount() {
                return this.stayNightCount > 0 ? Number(this.stayForm.unitPrice || 0) * this.stayNightCount : 0;
            },
            stayTotalAmount() {
                if (!this.selectedBooking) return this.stayRoomAmount;
                return Math.max(0,
                    this.stayRoomAmount +
                    Number(this.selectedBooking.extraAmount || 0) -
                    Number(this.selectedBooking.discountAmount || 0));
            }
        },
        mounted() {
            const bookingId = new URLSearchParams(window.location.search).get('bookingId');
            if (!bookingId) return;
            const booking = this.bookings.find(item => item.id === bookingId);
            if (booking) void this.openBooking(booking);
        },
        methods: {
            // The branch a booking belongs to; all API calls for it go to that branch.
            bookingPropertyId(bookingId) {
                const id = bookingId || this.selectedBooking?.id;
                const booking = (id && this.bookings.find(x => x.id === id)) || this.selectedBooking;
                return booking?.propertyId || this.propertyId;
            },
            loadedSinceText() {
                return this.loadedSinceUtc ? new Intl.DateTimeFormat('vi-VN', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(this.loadedSinceUtc)) : '';
            },
            // Older settled bookings, fetched only when asked so the page stays light on phones.
            async loadOlderBookings() {
                if (!this.loadedSinceUtc || this.loadingOlder) return;
                this.loadingOlder = true;
                try {
                    const branches = this.isAllScope && this.properties.length ? this.properties.map(x => x.id) : [this.propertyId];
                    const to = encodeURIComponent(this.loadedSinceUtc);
                    const lists = await Promise.all(branches.map(id => DeLongApi.get(`/api/admin/properties/${id}/bookings?to=${to}`)));
                    const known = new Set(this.bookings.map(x => x.id));
                    const older = lists.flat().filter(x => !known.has(x.id));
                    this.bookings.push(...older);
                    this.loadedSinceUtc = null;
                    this.notify(older.length ? `Đã tải thêm ${older.length} booking cũ.` : 'Không còn booking cũ hơn.', 'success');
                } catch (error) {
                    this.notify(this.friendlyError(error, 'Không thể tải booking cũ.'), 'error');
                } finally {
                    this.loadingOlder = false;
                }
            },
            branchName(propertyId) {
                return this.properties.find(x => x.id === propertyId)?.name || '';
            },
            money(value) {
                return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value || 0);
            },
            dateTimeText(value) {
                return new Intl.DateTimeFormat('vi-VN', {
                    timeZone,
                    day: '2-digit', month: '2-digit', year: 'numeric',
                    hour: '2-digit', minute: '2-digit', hour12: false
                }).format(new Date(value));
            },
            statusText(status) {
                return ({
                    0: 'Yêu cầu',
                    1: 'Giữ phòng',
                    2: 'Đã xác nhận',
                    3: 'Đang ở',
                    4: 'Hoàn tất',
                    5: 'Đã hủy',
                    6: 'Không đến'
                })[status] || `#${status}`;
            },
            statusClass(status) {
                if (status === 1) return 'warning';
                if (status === 2 || status === 3 || status === 4) return 'success';
                if (status === 5 || status === 6) return 'danger';
                return 'info';
            },
            creationOriginText(origin) {
                return ({ 1: 'Khách tự đặt', 2: 'Nhân viên tạo' })[Number(origin)] || 'Chưa xác định';
            },
            sourceText(source) {
                if (!source) return 'Không rõ nguồn';
                const value = String(source).trim();
                return ({ Website: 'Trang web', website: 'Trang web' })[value] || value;
            },
            paymentMethodText(method) {
                return ({ 0: 'Tiền mặt', 1: 'Chuyển khoản', 2: 'Thẻ', 3: 'Khác', 4: 'Pay2S', 5: 'SePay' })[method] || 'Khác';
            },
            friendlyError(error, fallback) {
                const problem = error?.problem || {};
                const marker = `${problem.code || ''} ${problem.type || ''}`.toLowerCase();
                if (error?.status === 409 || marker.includes('booking_conflict')) {
                    return 'Phòng này đã có lượt đặt trùng thời gian. Vui lòng kiểm tra lịch hoặc chọn phòng/thời gian khác.';
                }
                if (marker.includes('multiday_edit_requires_v2')) {
                    return 'Lượt lưu trú nhiều ngày cần được sửa bằng trình chỉnh sửa lưu trú.';
                }
                if (error?.status === 429) {
                    return 'Bạn thao tác quá nhanh. Vui lòng chờ một chút rồi thử lại.';
                }
                return error?.message || fallback;
            },
            roomNightlyRate(room) {
                if (!room) return null;
                const nightlyRates = (room.rates || []).filter(rate => Number(rate.type) === 2);
                if (room.id === this.selectedBooking?.roomId && this.selectedBooking?.roomRateId) {
                    const snapshotRate = nightlyRates.find(rate => rate.id === this.selectedBooking.roomRateId);
                    if (snapshotRate) return snapshotRate;
                }
                return nightlyRates
                    .filter(rate => rate.isActive)
                    .sort((a, b) => a.sortOrder - b.sortOrder)[0] || null;
            },
            canEditStay(booking) {
                return this.canManage && booking && Number(booking.type) === 1 && [0, 1, 2].includes(Number(booking.status));
            },
            async openBooking(booking) {
                this.selectedBooking = booking;
                this.syncCustomerRiskForm(booking);
                this.detail.open = true;
                await Promise.all([this.loadPayments(), this.loadGuestDetails(booking.id), this.loadPay2SIntent(booking.id)]);
            },
            syncCustomerRiskForm(booking) {
                this.customerRiskForm = {
                    note: booking?.customerNote || '',
                    isBlacklisted: booking?.customerIsBlacklisted === true,
                    blacklistReason: booking?.customerBlacklistReason || '',
                    isBlocked: booking?.customerIsBlocked === true
                };
            },
            async saveCustomerRisk() {
                if (!this.selectedBooking || this.savingCustomerRisk) return;
                if (this.customerRiskForm.isBlacklisted && !this.customerRiskForm.blacklistReason.trim()) {
                    return this.notify('Vui lòng nhập lý do đưa khách vào danh sách đen.', 'error');
                }
                this.savingCustomerRisk = true;
                try {
                    const customer = await DeLongApi.put(
                        `/api/admin/properties/${this.bookingPropertyId()}/customers/${this.selectedBooking.customerId}/internal-profile`,
                        {
                            note: this.customerRiskForm.note || null,
                            isBlacklisted: this.customerRiskForm.isBlacklisted,
                            blacklistReason: this.customerRiskForm.isBlacklisted ? (this.customerRiskForm.blacklistReason || null) : null,
                            isBlocked: this.customerRiskForm.isBlacklisted && this.customerRiskForm.isBlocked
                        });
                    const apply = booking => {
                        booking.customerNote = customer.note;
                        booking.customerIsBlacklisted = customer.isBlacklisted;
                        booking.customerBlacklistReason = customer.blacklistReason;
                        booking.customerIsBlocked = customer.isBlocked;
                    };
                    this.bookings.filter(x => x.customerId === customer.id).forEach(apply);
                    apply(this.selectedBooking);
                    this.syncCustomerRiskForm(this.selectedBooking);
                    this.notify('Đã lưu ghi chú và trạng thái khách hàng.', 'success');
                } catch (error) {
                    this.notify(this.friendlyError(error, 'Không thể lưu ghi chú khách hàng.'), 'error');
                } finally {
                    this.savingCustomerRisk = false;
                }
            },
            async loadPay2SIntent(bookingId) {
                try {
                    this.pay2sIntent = await DeLongApi.get(`/api/admin/properties/${this.bookingPropertyId(bookingId)}/pay2s/bookings/${bookingId}/latest-intent`);
                } catch (error) {
                    if (error?.status === 204 || error?.status === 404) this.pay2sIntent = null;
                    else this.notify(this.friendlyError(error, 'Không thể tải trạng thái thanh toán.'), 'error');
                }
            },
            async resolveLatePay2S() {
                if (!this.pay2sIntent || this.saving) return;
                const action = this.lateResolution.action;
                if (!window.confirm(action === 'refund'
                    ? 'Xác nhận bạn đã hoàn tiền cho khách và ghi nhận khoản hoàn trong hệ thống?'
                    : action === 'confirm' ? 'Xác nhận booking cũ nếu phòng vẫn còn trống?'
                        : 'Chuyển booking sang phòng/thời gian mới và xác nhận?')) return;
                this.saving = true;
                try {
                    await DeLongApi.post(`/api/admin/properties/${this.bookingPropertyId()}/pay2s/intents/${this.pay2sIntent.id}/resolve-late`, {
                        action,
                        note: this.lateResolution.note || null,
                        roomId: action === 'move' ? this.lateResolution.roomId : null,
                        checkInUtc: action === 'move' && this.lateResolution.checkInUtc ? new Date(this.lateResolution.checkInUtc).toISOString() : null,
                        checkOutUtc: action === 'move' && this.lateResolution.checkOutUtc ? new Date(this.lateResolution.checkOutUtc).toISOString() : null
                    });
                    await Promise.all([this.loadPayments(), this.reloadSelectedBooking(), this.loadPay2SIntent(this.selectedBooking.id)]);
                    this.notify('Đã xử lý khoản thanh toán đến muộn.', 'success');
                } catch (error) { this.notify(this.friendlyError(error, 'Không thể xử lý khoản thanh toán đến muộn.'), 'error'); }
                finally { this.saving = false; }
            },
            async loadGuestDetails(bookingId) {
                this.guestDetails = { loading: true, error: '', customerEmail: '', guestCount: 1, maxGuests: 1, policyAccepted: false, documents: [], checkInEmail: null };
                try {
                    const details = await DeLongApi.get(
                        `/api/admin/properties/${this.bookingPropertyId(bookingId)}/bookings/${bookingId}/guest-details`);
                    if (this.selectedBooking?.id !== bookingId) return;
                    this.guestDetails = {
                        ...details,
                        loading: false,
                        error: '',
                        documents: Array.isArray(details.documents) ? details.documents : []
                    };
                } catch (error) {
                    if (this.selectedBooking?.id !== bookingId) return;
                    this.guestDetails = {
                        loading: false,
                        error: error.message || 'Không thể tải dữ liệu khách.',
                        customerEmail: '', guestCount: 1, maxGuests: 1, policyAccepted: false, documents: [], checkInEmail: null
                    };
                }
            },
            async resendCheckInEmail() {
                if (!this.selectedBooking || this.sendingCheckInEmail) return;
                this.sendingCheckInEmail = true;
                try {
                    const status = await DeLongApi.post(
                        `/api/admin/properties/${this.bookingPropertyId()}/bookings/${this.selectedBooking.id}/guest-details/check-in-email`, {});
                    this.guestDetails.checkInEmail = status;
                    this.notify('Đã xếp hàng gửi hướng dẫn check-in.', 'success');
                } catch (error) {
                    this.notify(this.friendlyError(error, 'Không thể gửi hướng dẫn check-in.'), 'error');
                } finally {
                    this.sendingCheckInEmail = false;
                }
            },
            checkInEmailClass(status) {
                if (status === 'Sent') return 'is-sent';
                if (status === 'Failed') return 'is-failed';
                if (status === 'Queued') return 'is-queued';
                return '';
            },
            hasIdentity(side) {
                return this.guestDetails.documents.some(document => document.side === side);
            },
            identityUrl(bookingId, side) {
                return `/api/admin/properties/${this.bookingPropertyId(bookingId)}/bookings/${bookingId}/identity-documents/${side}`;
            },
            closeDetail() {
                if (this.saving) return;
                this.detail.open = false;
                this.stayEditor.open = false;
                this.paymentEditor.open = false;
                this.voidEditor.open = false;
                this.statusConfirm.open = false;
            },
            openStayEditor() {
                if (!this.canEditStay(this.selectedBooking)) return;
                this.stayForm = {
                    roomId: this.selectedBooking.roomId,
                    checkInDate: localDateKey(this.selectedBooking.checkInUtc),
                    checkOutDate: localDateKey(this.selectedBooking.checkOutUtc),
                    unitPrice: Number(this.selectedBooking.unitPrice || 0),
                    note: this.selectedBooking.note || ''
                };
                this.stayEditor.open = true;
            },
            closeStayEditor() {
                if (!this.saving) this.stayEditor.open = false;
            },
            stayRoomChanged() {
                const rate = this.selectedStayRate;
                if (rate) this.stayForm.unitPrice = Number(rate.price || 0);
            },
            validateStay() {
                if (!this.selectedBooking) return 'Không tìm thấy lượt đặt.';
                if (!this.stayForm.roomId) return 'Vui lòng chọn phòng.';
                if (!this.selectedStayRate) return 'Phòng này chưa có giá lưu trú theo đêm.';
                if (!this.stayForm.checkInDate || !this.stayForm.checkOutDate) return 'Vui lòng chọn ngày nhận và ngày trả.';
                if (this.stayNightCount < 1) return 'Ngày trả phải sau ngày nhận ít nhất 1 đêm.';
                if (this.stayNightCount > 30) return 'Mỗi lượt lưu trú online hiện hỗ trợ tối đa 30 đêm.';
                if (Number(this.stayForm.unitPrice || 0) <= 0) return 'Giá mỗi đêm phải lớn hơn 0.';
                return null;
            },
            async saveStay() {
                const validation = this.validateStay();
                if (validation) return this.notify(validation, 'error');

                const booking = this.selectedBooking;
                const rate = this.selectedStayRate;
                this.saving = true;
                try {
                    const updated = await DeLongApi.put(
                        `/api/admin/properties/${this.bookingPropertyId(booking.id)}/bookings/${booking.id}`,
                        {
                            roomId: this.stayForm.roomId,
                            customerId: booking.customerId,
                            customerName: booking.customerName,
                            customerPhone: booking.customerPhone,
                            type: 1,
                            roomRateId: rate.id,
                            rateName: rate.name,
                            unitPrice: Number(this.stayForm.unitPrice),
                            nightCount: this.stayNightCount,
                            checkIn: zonedLocalToIso(this.stayForm.checkInDate, rate.startTime),
                            checkOut: zonedLocalToIso(this.stayForm.checkOutDate, rate.endTime),
                            roomAmount: this.stayRoomAmount,
                            extraAmount: Number(booking.extraAmount || 0),
                            discountAmount: Number(booking.discountAmount || 0),
                            source: booking.source || null,
                            note: this.stayForm.note || null
                        });
                    const index = this.bookings.findIndex(item => item.id === updated.id);
                    if (index >= 0) this.bookings.splice(index, 1, updated);
                    this.selectedBooking = updated;
                    this.stayEditor.open = false;
                    this.notify(`Đã cập nhật lưu trú ${updated.nightCount} đêm cho ${updated.roomName}.`, 'success');
                } catch (error) {
                    this.notify(this.friendlyError(error, 'Không thể cập nhật lưu trú.'), 'error');
                } finally {
                    this.saving = false;
                }
            },
            async loadPayments() {
                if (!this.selectedBooking) return;
                this.loadingPayments = true;
                try {
                    this.payments = await DeLongApi.get(
                        `/api/admin/properties/${this.bookingPropertyId()}/bookings/${this.selectedBooking.id}/payments`);
                } catch (error) {
                    this.notify(this.friendlyError(error, 'Không thể tải thanh toán.'), 'error');
                } finally {
                    this.loadingPayments = false;
                }
            },
            async reloadSelectedBooking() {
                if (!this.selectedBooking) return;
                const updated = await DeLongApi.get(
                    `/api/admin/properties/${this.bookingPropertyId()}/bookings/${this.selectedBooking.id}`);
                const index = this.bookings.findIndex(x => x.id === updated.id);
                if (index >= 0) this.bookings.splice(index, 1, updated);
                this.selectedBooking = updated;
            },
            openPayment() {
                const suggested = Math.max(0, Number(this.selectedBooking?.balanceAmount || 0));
                this.paymentForm = { type: 0, method: 1, amount: suggested, reference: '', note: '' };
                this.paymentEditor.open = true;
            },
            async createPay2SIntent() {
                if (!this.selectedBooking || this.saving) return;
                this.saving = true;
                try {
                    const status = Number(this.selectedBooking.status);
                    const intent = await DeLongApi.post(`/api/admin/properties/${this.bookingPropertyId()}/pay2s/intents`, {
                        bookingId: this.selectedBooking.id,
                        cancelBookingOnExpiry: status === 0 || status === 1
                    });
                    this.pay2sEditor = { open: true, payUrl: intent.payUrl, amount: intent.amount, expiresAtUtc: intent.expiresAtUtc, releaseAtUtc: intent.releaseAtUtc };
                } catch (error) { this.notify(error.message || 'Không thể tạo QR thanh toán.', 'error'); }
                finally { this.saving = false; }
            },
            async copyPay2SLink() {
                try { await navigator.clipboard.writeText(new URL(this.pay2sEditor.payUrl, window.location.origin).href); this.notify('Đã sao chép liên kết thanh toán.', 'success'); }
                catch { this.notify('Không thể sao chép tự động. Hãy mở QR rồi sao chép địa chỉ.', 'error'); }
            },
            closePayment() { if (!this.saving) this.paymentEditor.open = false; },
            async savePayment() {
                if (!this.selectedBooking) return;
                if (Number(this.paymentForm.amount || 0) <= 0) return this.notify('Số tiền phải lớn hơn 0.', 'error');
                this.saving = true;
                try {
                    const payment = await DeLongApi.post(
                        `/api/admin/properties/${this.bookingPropertyId()}/bookings/${this.selectedBooking.id}/payments`,
                        {
                            type: Number(this.paymentForm.type),
                            method: Number(this.paymentForm.method),
                            amount: Number(this.paymentForm.amount),
                            occurredAt: null,
                            reference: this.paymentForm.reference || null,
                            note: this.paymentForm.note || null
                        });
                    this.payments.unshift(payment);
                    await this.reloadSelectedBooking();
                    this.paymentEditor.open = false;
                    this.notify(payment.type === 0 ? 'Đã ghi nhận khoản thu.' : 'Đã ghi nhận khoản hoàn tiền.', 'success');
                } catch (error) {
                    this.notify(this.friendlyError(error, 'Không thể ghi nhận thanh toán.'), 'error');
                } finally {
                    this.saving = false;
                }
            },
            openVoid(payment) {
                this.voidEditor = { open: true, payment, reason: '' };
            },
            closeVoid() { if (!this.saving) this.voidEditor.open = false; },
            async confirmVoid() {
                if (!this.voidEditor.payment) return;
                if (!this.voidEditor.reason.trim()) return this.notify('Vui lòng nhập lý do vô hiệu giao dịch.', 'error');
                this.saving = true;
                try {
                    const updated = await DeLongApi.post(
                        `/api/admin/properties/${this.bookingPropertyId()}/payments/${this.voidEditor.payment.id}/void`,
                        { reason: this.voidEditor.reason });
                    const index = this.payments.findIndex(x => x.id === updated.id);
                    if (index >= 0) this.payments.splice(index, 1, updated);
                    await this.reloadSelectedBooking();
                    this.voidEditor.open = false;
                    this.notify('Đã vô hiệu giao dịch. Lịch sử vẫn được giữ lại.', 'success');
                } catch (error) {
                    this.notify(this.friendlyError(error, 'Không thể vô hiệu giao dịch.'), 'error');
                } finally {
                    this.saving = false;
                }
            },
            nextActions(booking) {
                if (!booking) return [];
                if (booking.status === 0) return [
                    { status: 1, label: 'Giữ phòng', className: 'btn-light' },
                    { status: 2, label: 'Xác nhận', className: 'btn-primary' },
                    {
                        status: 5,
                        label: 'Hủy yêu cầu',
                        className: 'btn-danger',
                        confirmTitle: 'Hủy yêu cầu đặt phòng?',
                        confirmMessage: 'Yêu cầu sẽ chuyển sang trạng thái Đã hủy. Bạn vẫn có thể khôi phục nếu thao tác nhầm.'
                    }
                ];
                if (booking.status === 1) return [
                    { status: 2, label: 'Xác nhận', className: 'btn-primary' },
                    {
                        status: 5,
                        label: 'Hủy giữ phòng',
                        className: 'btn-danger',
                        confirmTitle: 'Hủy giữ phòng?',
                        confirmMessage: 'Phòng sẽ được giải phóng khỏi lượt đặt này. Bạn vẫn có thể khôi phục yêu cầu nếu thao tác nhầm.'
                    }
                ];
                if (booking.status === 2) return [
                    { status: 3, label: 'Nhận phòng', className: 'btn-primary' },
                    {
                        status: 6,
                        label: 'Khách không đến',
                        className: 'btn-light',
                        confirmTitle: 'Đánh dấu khách không đến?',
                        confirmMessage: 'Trạng thái này sẽ giải phóng phòng. Nếu bấm nhầm, bạn có thể khôi phục lại Đã xác nhận.'
                    },
                    {
                        status: 5,
                        label: 'Hủy đặt phòng',
                        className: 'btn-danger',
                        confirmTitle: 'Hủy lượt đặt phòng?',
                        confirmMessage: 'Lượt đặt sẽ bị hủy và phòng được giải phóng. Bạn vẫn có thể khôi phục yêu cầu nếu thao tác nhầm.'
                    }
                ];
                if (booking.status === 3) return [
                    { status: 4, label: 'Trả phòng / Hoàn tất', className: 'btn-primary' }
                ];
                if (booking.status === 5) return [
                    {
                        status: 0,
                        label: 'Khôi phục yêu cầu',
                        className: 'btn-light',
                        confirmTitle: 'Khôi phục lượt đặt?',
                        confirmMessage: 'Lượt đặt sẽ quay về trạng thái Yêu cầu. Sau đó bạn có thể giữ hoặc xác nhận phòng lại.'
                    }
                ];
                if (booking.status === 6) return [
                    {
                        status: 2,
                        label: 'Khôi phục đặt phòng',
                        className: 'btn-light',
                        confirmTitle: 'Khôi phục lượt đặt?',
                        confirmMessage: 'Lượt đặt sẽ quay lại Đã xác nhận. Hệ thống sẽ kiểm tra trùng phòng trước khi khôi phục.'
                    }
                ];
                return [];
            },
            requestStatus(action) {
                if (!action) return;
                if (Number(action.status) === 5) {
                    this.openCancelDialog();
                    return;
                }
                if (!action.confirmTitle) {
                    this.changeStatus(action.status);
                    return;
                }
                this.statusConfirm = {
                    open: true,
                    action,
                    title: action.confirmTitle,
                    message: action.confirmMessage || 'Bạn có chắc muốn thay đổi trạng thái này?'
                };
            },
            closeStatusConfirm() {
                if (!this.saving) this.statusConfirm.open = false;
            },
            async confirmStatusChange() {
                const action = this.statusConfirm.action;
                if (!action) return;
                this.statusConfirm.open = false;
                await this.changeStatus(action.status);
            },
            async changeStatus(status, extraBody) {
                if (!this.selectedBooking) return false;
                this.saving = true;
                try {
                    const updated = await DeLongApi.post(
                        `/api/admin/properties/${this.bookingPropertyId()}/bookings/${this.selectedBooking.id}/status`,
                        { status, ...(extraBody || {}) });
                    const index = this.bookings.findIndex(x => x.id === updated.id);
                    if (index >= 0) this.bookings.splice(index, 1, updated);
                    this.selectedBooking = updated;
                    this.notify(`Đã chuyển sang trạng thái “${this.statusText(updated.status)}”.`, 'success');
                    return true;
                } catch (error) {
                    const message = this.friendlyError(error, 'Không thể đổi trạng thái đặt phòng.');
                    this.reportCancelError?.(message);
                    this.notify(message, 'error');
                    return false;
                } finally {
                    this.saving = false;
                }
            },
            notify(message, type) {
                if (this.toast.timer) clearTimeout(this.toast.timer);
                const duration = type === 'error' ? 5200 : 3200;
                const timer = setTimeout(() => { this.toast.show = false; }, duration);
                this.toast = { show: true, message: String(message || ''), type, timer };
            }
        },
        mounted() {
            todayTimer = setInterval(() => { this.todayDateKey = localDateKey(new Date()); }, 60000);
        },
        beforeUnmount() {
            if (todayTimer) clearInterval(todayTimer);
        }
    }).mixin(window.DeLongMoneyInput || {}).mixin(window.DeLongBookingHistory).mixin(window.DeLongBookingCancel || {}).mount(root);
})();
