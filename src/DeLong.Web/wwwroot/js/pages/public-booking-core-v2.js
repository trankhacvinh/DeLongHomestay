(function () {
    const root = document.getElementById('public-booking-page');
    if (!root || !window.DeLongApi) return;

    const pageData = (() => {
        try { return JSON.parse(document.getElementById('public-booking-data')?.textContent || '{}'); }
        catch { return {}; }
    })();
    // Branch pages live at /h/{slug}/booking: never fall back to the first branch if the data tag is missing.
    const siteSlug = pageData.siteSlug || decodeURIComponent((window.location.pathname.match(/^\/h\/([^/]+)/) || [])[1] || '');
    const policyUrl = siteSlug ? `/api/public/booking-policy?siteSlug=${encodeURIComponent(siteSlug)}` : '/api/public/booking-policy';
    const state = {
        policy: null,
        email: '',
        guestCount: 2,
        front: null,
        back: null,
        secondFront: null,
        secondBack: null,
        frontUrl: '',
        backUrl: '',
        secondFrontUrl: '',
        secondBackUrl: '',
        savedIdentity: false,
        accountHasIdentity: false,
        authenticatedPhone: '',
        accountRestoreStarted: false,
        selectionSignature: '',
        baseTotal: 0
        ,accountSettings: null,
        accountRegistrationCompleted: false
    };

    function money(value) {
        return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(value || 0));
    }

    function escapeHtml(value) {
        return String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    }

    function normalizePhone(value) {
        return String(value || '').replace(/\D/g, '');
    }

    function updateSavedIdentityUi() {
        const identitySection = root.querySelector('.booking-primary-id-section');
        const existingNote = root.querySelector('.booking-saved-identity-note');
        if (!identitySection) return;
        identitySection.hidden = state.savedIdentity;
        if (!state.savedIdentity) {
            existingNote?.remove();
            return;
        }
        if (existingNote) return;
        const note = document.createElement('p');
        note.className = 'booking-saved-identity-note';
        note.textContent = 'Tài khoản đã có CCCD. Lượt đặt này sẽ dùng bản mới nhất đang lưu trong tài khoản.';
        identitySection.before(note);
    }

    async function restoreCustomerAccount() {
        try {
            const profile = await DeLongApi.get('/api/customer/account/profile');
            const nameInput = root.querySelector('[data-booking-customer-name]');
            const phoneInput = root.querySelector('[data-booking-customer-phone]');
            const emailInput = root.querySelector('[data-booking-email]');
            if (nameInput) { nameInput.value = profile.name || ''; nameInput.dispatchEvent(new Event('input', { bubbles: true })); }
            if (phoneInput) { phoneInput.value = profile.phone || ''; phoneInput.dispatchEvent(new Event('input', { bubbles: true })); }
            if (emailInput) { emailInput.value = profile.email || ''; state.email = profile.email || ''; }
            state.authenticatedPhone = normalizePhone(profile.phone);
            state.accountHasIdentity = !!profile.hasIdentityDocuments;
            state.savedIdentity = state.accountHasIdentity;
            updateSavedIdentityUi();
            const panel = root.querySelector('[data-booking-account-panel]');
            if (panel) {
                panel.hidden = false;
                panel.innerHTML = '<div class="booking-account-success"><strong>Đã điền thông tin từ tài khoản</strong><small>Bạn không cần nhập lại mật khẩu khi dùng đúng số điện thoại tài khoản.</small></div>';
            }
        } catch { }
    }

    async function checkCustomerAccount(wrapper) {
        const phone = root.querySelector('[data-booking-customer-phone]')?.value?.trim() || '';
        const panel = wrapper?.querySelector('[data-booking-account-panel]');
        if (!panel || phone.replace(/\D/g, '').length < 8) { if (panel) panel.hidden = true; return; }
        if (state.authenticatedPhone && normalizePhone(phone) === state.authenticatedPhone) {
            state.savedIdentity = state.accountHasIdentity;
            updateSavedIdentityUi();
            panel.hidden = false;
            panel.innerHTML = '<div class="booking-account-success"><strong>Đang dùng tài khoản đã đăng nhập</strong><small>Thông tin đã được điền sẵn, không cần nhập lại mật khẩu.</small></div>';
            return;
        }
        try {
            const query = new URLSearchParams({ phone });
            if (siteSlug) query.set('siteSlug', siteSlug);
            const status = await DeLongApi.get(`/api/public/customer-account/status?${query}`);
            panel.hidden = false;
            if (status.isBlocked) {
                panel.innerHTML = '<div class="booking-account-message is-error"><strong>Không thể đặt phòng bằng thông tin liên hệ này.</strong><small>Vui lòng liên hệ trực tiếp cơ sở để được hỗ trợ.</small></div>';
                return;
            }
            const hasAccount = status.hasAccount ?? status.exists;
            if (hasAccount) {
                panel.innerHTML = `<div class="booking-account-summary"><div><strong>Đã tìm thấy tài khoản</strong><small>Đăng nhập để tự điền hồ sơ và dùng CCCD đã lưu.</small></div></div><div class="booking-account-form"><label><span>Mật khẩu</span><input type="password" autocomplete="current-password" placeholder="Nhập mật khẩu" data-quick-password /></label><button type="button" data-quick-login>Đăng nhập & điền nhanh</button></div><p class="booking-account-message" data-account-message hidden></p>`;
                panel.querySelector('[data-quick-login]').addEventListener('click', async () => {
                    const button = panel.querySelector('[data-quick-login]');
                    try {
                        button.disabled = true; button.textContent = 'Đang đăng nhập…';
                        await DeLongApi.refreshAntiforgery();
                        await DeLongApi.post('/api/public/customer-account/login', { phone, password: panel.querySelector('[data-quick-password]').value, rememberMe: true });
                        await DeLongApi.refreshAntiforgery();
                        await restoreCustomerAccount(); panel.innerHTML = '<div class="booking-account-success"><strong>Đã điền thông tin từ tài khoản</strong><small>Bạn có thể tiếp tục hoàn tất yêu cầu đặt phòng.</small></div>';
                    } catch (error) {
                        const message = panel.querySelector('[data-account-message]');
                        message.hidden = false; message.textContent = error.message || 'Không thể đăng nhập.';
                        button.disabled = false; button.textContent = 'Đăng nhập & điền nhanh';
                    }
                });
            } else if (state.accountSettings?.registrationEnabled) {
                const accountTitle = status.exists ? 'Bạn đã từng đặt phòng tại đây' : 'Đặt phòng nhanh hơn vào lần sau';
                const accountDescription = status.exists
                    ? 'Hồ sơ khách đã có, nhưng chưa có tài khoản đăng nhập. Tạo mật khẩu để dùng lại thông tin lần sau.'
                    : (state.accountSettings.benefitText || 'Lưu hồ sơ và không phải nhập lại thông tin.');
                panel.innerHTML = `<div class="booking-account-summary"><div><strong>${escapeHtml(accountTitle)}</strong><small>${escapeHtml(accountDescription)}</small></div><button type="button" data-quick-register-open>Tạo tài khoản</button></div><div class="booking-account-register" data-quick-register-form hidden><label><span>Tạo mật khẩu</span><input type="password" minlength="8" autocomplete="new-password" placeholder="Ít nhất 8 ký tự" data-quick-new-password /></label><label class="booking-account-terms"><input type="checkbox" data-quick-terms /><span>Tôi đồng ý <button type="button" data-account-terms-open>${escapeHtml(state.accountSettings.termsTitle || 'điều khoản tài khoản')}</button></span></label><p class="booking-account-submit-note">Tài khoản sẽ được tạo cùng lúc khi bạn gửi yêu cầu đặt phòng.</p><p class="booking-account-message" data-account-message hidden></p><button type="button" class="booking-account-skip" data-quick-register-cancel>Bỏ qua, không tạo tài khoản</button></div>`;
                DeLongPassword.mount(panel.querySelector('[data-quick-new-password]'));
                panel.querySelector('[data-quick-register-open]').addEventListener('click', event => { event.currentTarget.hidden = true; panel.querySelector('[data-quick-register-form]').hidden = false; });
                panel.querySelector('[data-quick-register-cancel]').addEventListener('click', () => { panel.querySelector('[data-quick-register-form]').hidden = true; panel.querySelector('[data-quick-register-open]').hidden = false; });
                panel.querySelector('[data-account-terms-open]').addEventListener('click', openAccountTerms);
            } else panel.hidden = true;
        } catch { panel.hidden = true; }
    }

    function currentCapacity() {
        const embeddedCapacity = Number(root.querySelector('.public-embedded-selection-summary')?.dataset.roomCapacity || 0);
        if (Number.isFinite(embeddedCapacity) && embeddedCapacity > 0) return embeddedCapacity;
        const configuredCapacity = Number(root.querySelector('.public-booking-room.active')?.dataset.roomCapacity || 0);
        if (Number.isInteger(configuredCapacity) && configuredCapacity > 0) return configuredCapacity;
        const text = root.querySelector('.public-booking-room.active .public-booking-room-copy small')?.textContent || '';
        const match = text.match(/(\d+)\s*người/i);
        const capacity = match ? Number(match[1]) : 0;
        return Number.isFinite(capacity) && capacity > 0 ? capacity : 1;
    }

    function currentSelectionSignature() {
        const room = root.querySelector('.public-booking-room.active .public-booking-room-copy strong')?.textContent?.trim() || '';
        const quickRate = root.querySelector('.public-rate-choice.active span strong')?.textContent?.trim() || '';
        const nightlyRate = root.querySelector('.public-nightly-summary-copy > strong')?.textContent?.trim() || '';
        const date = root.querySelector('.public-booking-mobile-bar small')?.textContent?.trim() || '';
        return [room, quickRate || nightlyRate, date].join('|');
    }

    function parseMoneyText(value) {
        const digits = String(value || '').replace(/[^0-9]/g, '');
        return digits ? Number(digits) : 0;
    }

    function renderedBaseTotal() {
        return parseMoneyText(root.querySelector('.public-embedded-selection-total')?.textContent
            || root.querySelector('.public-summary-content dl .total dd')?.textContent
            || '');
    }

    function syncSelection() {
        const signature = currentSelectionSignature();
        if (signature && signature !== state.selectionSignature) {
            state.selectionSignature = signature;
            state.baseTotal = renderedBaseTotal();
        } else if (!state.baseTotal) {
            state.baseTotal = renderedBaseTotal();
        }
        const capacity = currentCapacity();
        state.guestCount = Math.max(1, Math.min(state.guestCount, capacity));
        return capacity;
    }

    function currentSurcharge() {
        if (!state.policy) return 0;
        return Math.max(0, state.guestCount - Number(state.policy.includedGuests || 0)) * Number(state.policy.extraGuestFeePerPerson || 0);
    }

    function currentEstimatedTotal() {
        return Math.max(0, Number(state.baseTotal || 0)) + currentSurcharge();
    }

    function setText(node, text) {
        if (node && node.textContent !== text) node.textContent = text;
    }

    function syncDisplayedTotal() {
        if (!state.baseTotal) return;
        const text = money(currentEstimatedTotal());
        setText(root.querySelector('.public-embedded-selection-total'), text);
        setText(root.querySelector('.public-summary-content dl .total dd'), text);
        setText(root.querySelector('.public-booking-mobile-bar strong'), text);
    }

    document.addEventListener('delong:voucher-total-changed', () => {
        state.baseTotal = renderedBaseTotal();
        const wrapper = root.querySelector('[data-booking-v2-fields]');
        if (wrapper) updateGuestSummary(wrapper);
    });

    function updateGuestSummary(container) {
        if (!container || !state.policy) return;
        const capacity = syncSelection();
        const count = container.querySelector('[data-booking-guest-count]');
        setText(count, String(state.guestCount));

        const minus = container.querySelector('[data-guest-minus]');
        const plus = container.querySelector('[data-guest-plus]');
        if (minus) minus.disabled = state.guestCount <= 1;
        if (plus) {
            plus.disabled = state.guestCount >= capacity;
            plus.title = state.guestCount >= capacity ? `Phòng này tối đa ${capacity} khách.` : 'Tăng số khách';
        }
        const secondIdentity = container.querySelector('[data-second-identity]');
        if (secondIdentity) secondIdentity.hidden = state.guestCount < 3;

        const summary = container.querySelector('[data-booking-guest-summary]');
        const included = Math.min(Number(state.policy.includedGuests || 2), capacity);
        const fee = Number(state.policy.extraGuestFeePerPerson || 0);
        const surcharge = currentSurcharge();
        const total = currentEstimatedTotal();
        const summaryText = surcharge > 0
            ? `Phụ thu ${money(surcharge)} · Tổng dự kiến ${money(total)} · Tối đa ${capacity} khách.`
            : `${included} khách đầu đã gồm trong giá${fee > 0 && capacity > included ? `; từ khách tiếp theo +${money(fee)}/người` : ''}. Tối đa ${capacity} khách.`;
        setText(summary, summaryText);
        syncDisplayedTotal();
    }

    function revokePreview(side) {
        const key = `${side}Url`;
        if (state[key]) URL.revokeObjectURL(state[key]);
        state[key] = '';
    }

    // Background upload: each photo goes to the server as soon as it is picked, while the guest is
    // still filling in the form. On submit the booking just claims the staged photos, so a slow
    // mobile uplink no longer makes the guest wait after pressing submit. Uploads run one at a time
    // so they never split the uplink; anything not staged in time falls back to the normal upload.
    const stagingKey = (() => {
        if (window.crypto?.randomUUID) return window.crypto.randomUUID();
        const bytes = new Uint8Array(24); window.crypto.getRandomValues(bytes);
        return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    })();
    const stagedUploads = new Map();
    const preparedFiles = new WeakMap();
    let stagingQueue = Promise.resolve();

    function cancelStagedUpload(uploadSide) {
        const entry = stagedUploads.get(uploadSide);
        if (!entry) return;
        entry.cancelled = true; entry.xhr?.abort();
        stagedUploads.delete(uploadSide);
    }

    function stageIdentity(uploadSide, file, prepared, onStaged) {
        cancelStagedUpload(uploadSide);
        const entry = { file, cancelled: false, xhr: null, onProgress: null };
        const query = siteSlug ? `?siteSlug=${encodeURIComponent(siteSlug)}` : '';
        entry.promise = stagingQueue.then(() => new Promise((resolve, reject) => {
            if (entry.cancelled) { reject(new Error('cancelled')); return; }
            const form = new FormData();
            form.append('file', prepared, prepared.name || `${uploadSide}.jpg`);
            const xhr = new XMLHttpRequest(); entry.xhr = xhr;
            xhr.open('POST', `/api/public/identity-staging/${uploadSide}${query}`);
            xhr.withCredentials = true; xhr.timeout = 180000;
            xhr.setRequestHeader('Accept', 'application/json');
            xhr.setRequestHeader('X-CSRF-TOKEN', document.querySelector('meta[name="csrf-token"]')?.content || '');
            xhr.setRequestHeader('X-Identity-Staging-Key', stagingKey);
            xhr.upload.onprogress = event => {
                const percent = event.lengthComputable && event.total > 0 ? Math.round(event.loaded / event.total * 100) : null;
                entry.onProgress?.(percent);
            };
            xhr.onload = () => {
                let payload; try { payload = JSON.parse(xhr.responseText); } catch { }
                if (xhr.status >= 200 && xhr.status < 300 && payload?.side === uploadSide) resolve(); else reject(new Error('staging failed'));
            };
            xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new Error('staging failed'));
            xhr.send(form);
        }));
        stagingQueue = entry.promise.catch(() => {});
        entry.promise.then(() => { entry.done = true; if (!entry.cancelled) onStaged?.(); }, () => {});
        entry.promise.catch(() => {});
        stagedUploads.set(uploadSide, entry);
        return entry;
    }

    function setDocument(side, file, card) {
        const oldFile=state[side];
        if(oldFile&&oldFile!==file&&!['front','back','secondFront','secondBack'].some(key=>key!==side&&state[key]===oldFile))window.DeLongImageUpload.discardFile?.(oldFile);
        revokePreview(side);
        cancelStagedUpload(side.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`));
        state[side] = file || null;
        const preview = card.querySelector('img');
        const empty = card.querySelector('.booking-id-empty');
        const remove = card.querySelector('[data-remove-id]');
        const message = card.querySelector('[data-id-message]');
        const version = String(Number(card.dataset.fileVersion || 0) + 1);
        card.dataset.fileVersion = version;
        preview.removeAttribute('src'); preview.hidden = true;
        if (file) {
            empty.hidden = false;
            remove.hidden = false;
            message.hidden = false; message.textContent = 'Đang xử lý ảnh…'; message.classList.remove('is-error');
            const uploadSide = side.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
            window.DeLongImageUpload.prepareFile(`/api/public/booking-requests/prepare/identity-documents/${uploadSide}`, file).then(prepared => {
                if (card.dataset.fileVersion !== version || state[side] !== file) return;
                const key = `${side}Url`; state[key] = URL.createObjectURL(prepared);
                preview.src = state[key]; preview.hidden = false; empty.hidden = true;
                message.hidden = true; card.classList.add('has-image');
                stageIdentity(uploadSide, file, prepared, () => {
                    if (card.dataset.fileVersion !== version || state[side] !== file) return;
                    message.hidden = false; message.textContent = 'Đã tải lên'; message.classList.remove('is-error');
                });
                preparedFiles.set(file, prepared);
            }).catch(error => {
                if (card.dataset.fileVersion !== version) return;
                message.hidden = false; message.textContent = error.message || 'Không thể xử lý ảnh. Vui lòng chọn lại.'; message.classList.add('is-error');
            });
        } else {
            empty.hidden = false;
            remove.hidden = true;
            message.hidden = true;
            card.classList.remove('has-image');
        }
    }

    function createIdentityCard(side, label) {
        const card = document.createElement('div');
        card.className = 'booking-id-card';
        card.dataset.identitySide = side;
        card.innerHTML = `
            <button type="button" class="booking-id-picker" data-browse-preview aria-label="Chọn ${escapeHtml(label)} từ thư viện ảnh">
                <img alt="${escapeHtml(label)}" hidden />
                <span class="booking-id-empty"><span class="booking-id-icon" aria-hidden="true">▧+</span><strong>${escapeHtml(label)}</strong><small>Chụp mới hoặc chọn ảnh có sẵn</small></span>
            </button>
            <button type="button" class="booking-id-remove" data-remove-id title="Bỏ ảnh" aria-label="Bỏ ${escapeHtml(label)}" hidden>×</button>
            <div class="booking-id-actions">
                <button type="button" data-capture-id><span aria-hidden="true">⌾</span> Chụp ảnh</button>
                <button type="button" data-browse-id><span aria-hidden="true">▧</span> Chọn ảnh</button>
            </div>
            <p class="booking-id-message" data-id-message role="status" aria-live="polite" hidden></p>
            <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" data-camera-input hidden />
            <input type="file" accept="image/jpeg,image/png,image/webp" data-library-input hidden />`;
        const cameraInput = card.querySelector('[data-camera-input]');
        const libraryInput = card.querySelector('[data-library-input]');
        card.querySelector('[data-capture-id]').addEventListener('click', () => cameraInput.click());
        card.querySelector('[data-browse-id]').addEventListener('click', () => libraryInput.click());
        card.querySelector('[data-browse-preview]').addEventListener('click', () => libraryInput.click());
        const selectFile = async input => {
            const picked = input.files?.[0] || null;
            if (picked && picked.size > 60 * 1024 * 1024) {
                window.alert('Mỗi ảnh CCCD tối đa 60 MB.');
                input.value = '';
                return;
            }
            const pick = String(Number(card.dataset.pick || 0) + 1);
            card.dataset.pick = pick;
            let file = picked;
            try {
                // Read the photo now: Android may revoke access to it later (see keepReadable).
                if (picked && window.DeLongImageUpload.keepReadable) file = await window.DeLongImageUpload.keepReadable(picked);
            } catch (error) {
                if (card.dataset.pick !== pick) return;
                input.value = '';
                setDocument(side, null, card);
                const message = card.querySelector('[data-id-message]');
                message.hidden = false; message.textContent = error.message; message.classList.add('is-error');
                return;
            }
            if (card.dataset.pick !== pick) return;
            input.value = '';
            setDocument(side, file, card);
        };
        cameraInput.addEventListener('change', () => selectFile(cameraInput));
        libraryInput.addEventListener('change', () => selectFile(libraryInput));
        card.querySelector('[data-remove-id]').addEventListener('click', event => {
            event.stopPropagation();
            cameraInput.value = '';
            libraryInput.value = '';
            card.dataset.pick = String(Number(card.dataset.pick || 0) + 1);
            setDocument(side, null, card);
        });
        return card;
    }

    function openPolicy() {
        if (!state.policy) return;
        let modal = document.getElementById('booking-policy-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'booking-policy-modal';
            modal.className = 'booking-policy-modal';
            modal.innerHTML = `
                <div class="booking-policy-dialog" role="dialog" aria-modal="true" aria-labelledby="booking-policy-title">
                    <div class="booking-policy-head"><div><span>NỘI QUY</span><h2 id="booking-policy-title"></h2></div><button type="button" aria-label="Đóng">×</button></div>
                    <div class="booking-policy-copy"></div>
                    <div class="booking-policy-actions"><button type="button" class="public-btn public-btn-primary">Đã đọc</button></div>
                </div>`;
            document.body.appendChild(modal);
            modal.addEventListener('click', event => { if (event.target === modal) closePolicy(); });
            modal.querySelector('.booking-policy-head button').addEventListener('click', closePolicy);
            modal.querySelector('.booking-policy-actions button').addEventListener('click', closePolicy);
        }
        modal.querySelector('#booking-policy-title').textContent = state.policy.policyTitle || 'Nội quy & Chính sách';
        modal.querySelector('.booking-policy-copy').innerHTML = state.policy.policyText || '';
        modal.classList.add('is-open');
        document.documentElement.classList.add('booking-policy-open');
    }

    function closePolicy() {
        document.getElementById('booking-policy-modal')?.classList.remove('is-open');
        document.getElementById('booking-account-terms-modal')?.classList.remove('is-open');
        document.documentElement.classList.remove('booking-policy-open');
    }

    function openAccountTerms() {
        if (!state.accountSettings) return;
        let modal = document.getElementById('booking-account-terms-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'booking-account-terms-modal';
            modal.className = 'booking-policy-modal';
            modal.innerHTML = `
                <div class="booking-policy-dialog" role="dialog" aria-modal="true" aria-labelledby="booking-account-terms-title">
                    <div class="booking-policy-head"><div><span>TÀI KHOẢN KHÁCH</span><h2 id="booking-account-terms-title"></h2></div><button type="button" aria-label="Đóng">×</button></div>
                    <div class="booking-policy-copy"></div>
                    <div class="booking-policy-actions"><button type="button" class="public-btn public-btn-primary">Đã đọc</button></div>
                </div>`;
            document.body.appendChild(modal);
            modal.addEventListener('click', event => { if (event.target === modal) closePolicy(); });
            modal.querySelector('.booking-policy-head button').addEventListener('click', closePolicy);
            modal.querySelector('.booking-policy-actions button').addEventListener('click', closePolicy);
        }
        modal.querySelector('#booking-account-terms-title').textContent = state.accountSettings.termsTitle || 'Điều khoản tài khoản khách';
        modal.querySelector('.booking-policy-copy').innerHTML = state.accountSettings.termsHtml || '<p>Chưa có nội dung điều khoản.</p>';
        modal.classList.add('is-open');
        document.documentElement.classList.add('booking-policy-open');
        modal.querySelector('.booking-policy-head button').focus();
    }

    function injectFields() {
        if (!state.policy) return;
        const grid = root.querySelector('.public-contact-step .public-form-grid');
        if (!grid) return;
        const existing = grid.querySelector('[data-booking-v2-fields]');
        if (existing) {
            updateGuestSummary(existing);
            return;
        }

        const wrapper = document.createElement('div');
        wrapper.className = 'public-form-full booking-v2-fields';
        wrapper.dataset.bookingV2Fields = 'true';
        wrapper.innerHTML = `
            <div class="booking-account-panel" data-booking-account-panel hidden></div>
            <div class="booking-v2-contact-row">
                <label class="booking-email-field"><span>Email *</span><input data-booking-email type="email" maxlength="254" autocomplete="off" placeholder="Nhập địa chỉ email" /><small aria-hidden="true">&nbsp;</small></label>
                <div class="booking-guest-field">
                    <span>Số lượng khách *</span>
                    <div class="booking-guest-stepper"><button type="button" data-guest-minus aria-label="Giảm số khách">−</button><strong data-booking-guest-count>${state.guestCount}</strong><button type="button" data-guest-plus aria-label="Tăng số khách">+</button></div>
                    <small data-booking-guest-summary></small>
                </div>
            </div>
            <p class="booking-identity-warning">Lưu ý: Quý khách vui lòng khai báo đúng số lượng người. Nếu phát sinh thêm người, vui lòng thông báo trước cho Home. Trường hợp vi phạm, Home có quyền hủy phòng và không hoàn trả chi phí đã thanh toán</p>
            <p class="booking-identity-warning">Vui lòng dùng số điện thoại và CCCD chính chủ để đặt phòng.</p>
            <div class="booking-id-section booking-primary-id-section">
                <div class="booking-id-heading"><div><strong>CCCD / giấy tờ tùy thân${state.policy.requireIdentityDocuments ? ' *' : ''}</strong><small>Ảnh được mã hóa trước khi lưu xuống ổ đĩa; không đưa vào thư viện ảnh công khai.</small></div><span>${state.policy.requireIdentityDocuments ? 'Bắt buộc' : 'Không bắt buộc'}</span></div>
                <div class="booking-id-grid" data-id-grid></div>
            </div>
            <div class="booking-id-section" data-second-identity hidden>
                <div class="booking-id-heading"><div><strong>CCCD của người thứ hai *</strong><small>Từ 3 khách trở lên cần thêm căn cước của một người đi cùng.</small></div><span>Bắt buộc</span></div>
                <div class="booking-id-grid" data-second-id-grid></div>
            </div>
            <p class="booking-submit-progress" data-booking-progress role="status" aria-live="polite" hidden></p>
            <label class="booking-policy-check"><input type="checkbox" data-policy-accepted /><span>Tôi đã đọc và đồng ý với <button type="button" data-open-policy>${escapeHtml(state.policy.policyTitle || 'Nội quy & Chính sách')}</button>.</span></label>`;

        const note = grid.querySelector('.public-form-full');
        if (note) grid.insertBefore(wrapper, note);
        else grid.appendChild(wrapper);

        const email = wrapper.querySelector('[data-booking-email]');
        email.value = state.email || '';
        email.addEventListener('input', () => { state.email = email.value; });
        const phoneInput = root.querySelector('[data-booking-customer-phone]');
        if (phoneInput && !phoneInput.dataset.customerAccountBound) {
            phoneInput.dataset.customerAccountBound = 'true';
            phoneInput.addEventListener('input', () => {
                if (!state.authenticatedPhone || normalizePhone(phoneInput.value) === state.authenticatedPhone) return;
                state.savedIdentity = false;
                updateSavedIdentityUi();
            });
            phoneInput.addEventListener('blur', () => checkCustomerAccount(wrapper));
        }
        wrapper.querySelector('[data-guest-minus]').addEventListener('click', () => {
            state.guestCount = Math.max(1, state.guestCount - 1);
            updateGuestSummary(wrapper);
        });
        wrapper.querySelector('[data-guest-plus]').addEventListener('click', () => {
            const capacity = currentCapacity();
            state.guestCount = Math.min(capacity, state.guestCount + 1);
            updateGuestSummary(wrapper);
        });
        wrapper.querySelector('[data-open-policy]').addEventListener('click', openPolicy);
        const idGrid = wrapper.querySelector('[data-id-grid]');
        idGrid.appendChild(createIdentityCard('front', 'Mặt trước'));
        idGrid.appendChild(createIdentityCard('back', 'Mặt sau'));
        const secondIdGrid = wrapper.querySelector('[data-second-id-grid]');
        secondIdGrid.appendChild(createIdentityCard('secondFront', 'Mặt trước người thứ hai'));
        secondIdGrid.appendChild(createIdentityCard('secondBack', 'Mặt sau người thứ hai'));
        updateGuestSummary(wrapper);
        updateSavedIdentityUi();

        if (root.dataset.customerAuthenticated === 'true' && !state.accountRestoreStarted) {
            state.accountRestoreStarted = true;
            restoreCustomerAccount();
        }

        const notice = root.querySelector('.public-booking-notice');
        if (notice) notice.innerHTML = 'Phòng chỉ được giữ khi bạn gửi thông tin và hệ thống tạo phiên thanh toán thành công.';
    }

    function validateExtraFields() {
        const wrapper = root.querySelector('[data-booking-v2-fields]');
        if (!wrapper || !state.policy) return 'Đang tải thông tin đặt phòng. Vui lòng thử lại sau vài giây.';
        const email = wrapper.querySelector('[data-booking-email]');
        if (!email.value.trim() || !email.checkValidity()) return 'Vui lòng nhập email hợp lệ.';
        const capacity = currentCapacity();
        if (state.guestCount < 1) return 'Vui lòng chọn số lượng khách.';
        if (state.guestCount > capacity) return `Phòng này tối đa ${capacity} khách.`;
        if (!wrapper.querySelector('[data-policy-accepted]').checked) return `Bạn cần đọc và đồng ý với ${state.policy.policyTitle || 'Nội quy & Chính sách'}.`;
        if (state.policy.requireIdentityDocuments && !state.savedIdentity && (!state.front || !state.back)) return 'Vui lòng chọn ảnh CCCD mặt trước và mặt sau.';
        if (state.guestCount >= 3 && (!state.secondFront || !state.secondBack)) return 'Từ 3 khách trở lên, vui lòng tải đủ hai mặt CCCD của người thứ hai.';
        const registrationForm = wrapper.querySelector('[data-quick-register-form]');
        if (registrationForm && !registrationForm.hidden && !state.accountRegistrationCompleted) {
            const password = registrationForm.querySelector('[data-quick-new-password]')?.value || '';
            if (!DeLongPassword.evaluate(password).valid) return DeLongPassword.requirement;
            if (!registrationForm.querySelector('[data-quick-terms]')?.checked)
                return 'Bạn cần đồng ý điều khoản tài khoản khách.';
        }
        state.email = email.value.trim();
        return null;
    }

    async function createPendingCustomerAccount(originalPost) {
        const wrapper = root.querySelector('[data-booking-v2-fields]');
        const form = wrapper?.querySelector('[data-quick-register-form]');
        if (!form || form.hidden || state.accountRegistrationCompleted) return;

        const phone = root.querySelector('[data-booking-customer-phone]')?.value?.trim() || '';
        const name = root.querySelector('[data-booking-customer-name]')?.value?.trim() || '';
        const password = form.querySelector('[data-quick-new-password]').value;
        const query = siteSlug ? `?siteSlug=${encodeURIComponent(siteSlug)}` : '';
        await DeLongApi.refreshAntiforgery();
        await originalPost(`/api/public/customer-account/register${query}`, {
            phone,
            password,
            name,
            email: state.email || null,
            termsAccepted: true,
            termsVersion: state.accountSettings.termsVersion
        });
        await DeLongApi.refreshAntiforgery();
        const verificationQuery = new URLSearchParams({ phone });
        if (siteSlug) verificationQuery.set('siteSlug', siteSlug);
        const verification = await DeLongApi.get(`/api/public/customer-account/status?${verificationQuery}`);
        if (!(verification.hasAccount ?? verification.exists))
            throw new Error('Tài khoản chưa được lưu. Yêu cầu đặt phòng chưa được gửi.');
        state.accountRegistrationCompleted = true;
        wrapper.querySelector('[data-booking-account-panel]').innerHTML = '<div class="booking-account-success"><strong>Đã tạo tài khoản</strong><small>Yêu cầu đặt phòng đang được gửi…</small></div>';
    }

    function setProgress(message) {
        const element = root.querySelector('[data-booking-progress]');
        if (element) { element.textContent = message; element.hidden = !message; }
    }

    async function withBookingTimeout(action) {
        const controller = new AbortController();
        let timer;
        const timeout = new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); const error = new Error('timeout'); error.name = 'AbortError'; reject(error); }, 120000); });
        try { return await Promise.race([action(controller.signal), timeout]); }
        catch (error) {
            if (error.name === 'AbortError')
                throw new Error('Yêu cầu mất quá nhiều thời gian. Vui lòng kiểm tra mạng rồi bấm gửi lại; hệ thống sẽ dùng lại lượt đặt hiện tại.');
            throw error;
        } finally { clearTimeout(timer); }
    }

    const uploadedIdentityFiles = new Map();

    async function uploadIdentity(bookingId, side, file, requestKey, reportProgress = setProgress) {
        const uploaded = uploadedIdentityFiles.get(bookingId) || new Map();
        uploadedIdentityFiles.set(bookingId, uploaded);
        if (uploaded.get(side) === file) return;
        const query = siteSlug ? `?siteSlug=${encodeURIComponent(siteSlug)}` : '';
        const prepared = await window.DeLongImageUpload.prepareFile(`/api/public/booking-requests/${encodeURIComponent(bookingId)}/identity-documents/${side}${query}`, file);
        const form = new FormData();
        form.append('file', prepared, prepared.name || `${side}.jpg`);
        const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
        const label = { front:'mặt trước',back:'mặt sau','second-front':'mặt trước người thứ hai','second-back':'mặt sau người thứ hai' }[side];
        try {
            await new Promise((resolve, reject) => {
                const xhr = new XMLHttpRequest(); let idle; let finished = false;
                const done = (error) => { if(finished)return;finished=true;clearTimeout(idle);xhr.upload.onprogress=null;error?reject(error):resolve(); };
                const touch = () => { clearTimeout(idle);idle=setTimeout(()=>{done(new Error('Tải ảnh không có tiến triển. Kiểm tra kết nối và bấm gửi lại.'));xhr.abort();},30000); };
                xhr.open('POST', `/api/public/booking-requests/${encodeURIComponent(bookingId)}/identity-documents/${side}${query}`);
                xhr.withCredentials = true; xhr.timeout = 180000;
                xhr.setRequestHeader('Accept','application/json');xhr.setRequestHeader('X-CSRF-TOKEN',csrf);xhr.setRequestHeader('Idempotency-Key',requestKey);
                xhr.upload.onprogress = event => { touch();reportProgress(event.lengthComputable && event.total>0 ? `Đang tải CCCD ${label}… ${Math.round(event.loaded/event.total*100)}%` : `Đang tải CCCD ${label}…`); };
                xhr.upload.onload = () => {touch();reportProgress(`Đang lưu CCCD ${label} bảo mật…`);};
                xhr.onload = () => {
                    let payload;try{payload=JSON.parse(xhr.responseText);}catch{}
                    if(xhr.status>=200 && xhr.status<300 && payload?.side===side){done();return;}
                    const error=new Error(payload?.detail||payload?.title||'Không thể lưu ảnh CCCD.');error.status=xhr.status;done(error);
                };
                xhr.onerror=()=>done(new Error('Mất kết nối khi tải ảnh CCCD.'));
                xhr.ontimeout=()=>done(new Error('Tải ảnh mất quá nhiều thời gian. Kiểm tra kết nối và bấm gửi lại.'));
                xhr.onabort=()=>done(new Error('Tải ảnh bị gián đoạn.'));
                reportProgress(`Đang tải CCCD ${label}…`);touch();xhr.send(form);
            });
            uploaded.set(side, file);
        } catch(error){error.identityUploadFailed=true;throw error;}
    }

    let paymentWarmupImage;
    async function warmPaymentQr(result) {
        if (!result.paymentOrderId || !result.paymentUrl) return;
        const target = new URL(result.paymentUrl, window.location.origin);
        if (target.origin !== window.location.origin || target.pathname !== '/payment/sepay') return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const payment = await DeLongApi.get(`/api/public/payments/sepay/${encodeURIComponent(result.paymentOrderId)}`, {signal:controller.signal});
            if (!payment?.qrUrl) return;
            const qr = new URL(payment.qrUrl);
            if (qr.protocol !== 'https:' || qr.hostname !== 'vietqr.app') return;
            paymentWarmupImage = new Image();
            paymentWarmupImage.referrerPolicy = 'no-referrer';
            paymentWarmupImage.src = qr.href;
        } catch { /* Warming is optional; checkout retains its normal QR retry flow. */ }
        finally { clearTimeout(timer); }
    }

    async function claimStagedIdentity(bookingId, documents, stage, headers, originalPost) {
        const labels = {'front':'mặt trước','back':'mặt sau','second-front':'mặt trước người thứ hai','second-back':'mặt sau người thứ hai'};
        const ready = [];
        for (const [side, file] of documents) {
            const entry = stagedUploads.get(side);
            if (!entry || entry.file !== file) continue;
            const row = stage.querySelector(`[data-upload-side="${side}"]`);
            // A staged upload that stops progressing for 30s is dropped; the normal upload retries it.
            let stall;
            const touch = () => { clearTimeout(stall); stall = setTimeout(() => entry.xhr?.abort(), 30000); };
            if (!entry.done) {
                if (row) row.textContent = `Đang tải CCCD ${labels[side]}…`;
                entry.onProgress = percent => { touch(); if (row) row.textContent = percent === null ? `Đang tải CCCD ${labels[side]}…` : `Đang tải CCCD ${labels[side]}… ${percent}%`; };
                touch();
            }
            try { await entry.promise; ready.push(side); }
            catch { /* Not staged: the normal upload below sends this side. */ }
            finally { entry.onProgress = null; clearTimeout(stall); }
        }
        if (!ready.length) return;
        const query = siteSlug ? `?siteSlug=${encodeURIComponent(siteSlug)}` : '';
        let claimed = [];
        try {
            const response = await originalPost(`/api/public/booking-requests/${encodeURIComponent(bookingId)}/identity-staging/claim${query}`, { stagingKey, sides: ready }, headers);
            claimed = Array.isArray(response?.sides) ? response.sides : [];
        } catch { return; }
        const uploaded = uploadedIdentityFiles.get(bookingId) || new Map();
        uploadedIdentityFiles.set(bookingId, uploaded);
        for (const [side, file] of documents) {
            if (!claimed.includes(side)) continue;
            uploaded.set(side, file);
            const row = stage.querySelector(`[data-upload-side="${side}"]`);
            if (row) row.textContent = 'Đã lưu ' + labels[side];
        }
    }

    // Photos chosen earlier in the form are usually already staged on the server. Their sides go
    // with the booking request so the server attaches them before answering: guests often close
    // the page right after booking. A side still uploading is not waited for; it goes through the
    // background upload after the booking as before.
    function stagedSidesForSubmit(documents) {
        const staged = [];
        for (const [side, file] of documents) {
            const entry = stagedUploads.get(side);
            if (entry && entry.done && !entry.cancelled && entry.file === file) staged.push(side);
        }
        return staged;
    }

    function markServerClaimed(bookingId, documents, sides) {
        if (!Array.isArray(sides) || !sides.length) return;
        const uploaded = uploadedIdentityFiles.get(bookingId) || new Map();
        uploadedIdentityFiles.set(bookingId, uploaded);
        for (const [side, file] of documents) if (sides.includes(side)) uploaded.set(side, file);
    }

    // Guests must reach the QR at once: the booking is saved, so the remaining CCCD work (claiming
    // staged photos, uploading any still in flight, /complete) moves to the next page. The prepared
    // photos are kept in IndexedDB and identity-handoff.js finishes them on the payment page while the
    // guest scans the QR. Returns false when IndexedDB is unusable; the caller then uploads here.
    async function handOffIdentity(result, documents, requestKey) {
        const handoff = window.DeLongIdentityHandoff;
        if (!handoff?.isSupported?.()) return false;
        try {
            const sides = [];
            const attached = Array.isArray(result.identitySides) ? result.identitySides : [];
            for (const [side, file] of documents) {
                if (attached.includes(side)) continue; // already on the booking (attached by the server)
                const entry = stagedUploads.get(side);
                const staged = !!(entry && entry.done && entry.file === file);
                let blob = preparedFiles.get(file) || null;
                if (!blob) blob = await window.DeLongImageUpload.prepareFile(`/api/public/booking-requests/prepare/identity-documents/${side}`, file);
                // Keep the blob even for staged sides: if the staged copy expired, it is uploaded instead.
                sides.push({ side, staged, blob });
            }
            await handoff.save({ bookingId: result.bookingId, requestKey, siteSlug: siteSlug || '', stagingKey, sides });
            return true;
        } catch { return false; }
    }

    function showPaymentStage(documents, hasPayment) {
        root.querySelector('[data-booking-payment-stage]')?.remove();
        const stage = document.createElement('section');
        stage.dataset.bookingPaymentStage = '';
        stage.className = 'booking-payment-stage';
        stage.tabIndex = -1;
        stage.setAttribute('aria-live','polite');
        stage.innerHTML = '<h2>Chuẩn bị thanh toán</h2><p>Đang lưu giấy tờ để chuyển sang quét mã QR. Vui lòng giữ màn hình này.</p><ul data-upload-status></ul><p data-payment-stage-status role="status"></p>';
        if (!hasPayment) { stage.querySelector('h2').textContent='Hoàn tất đặt phòng';stage.querySelector('p').textContent='Đang lưu giấy tờ để hoàn tất lượt đặt. Vui lòng giữ màn hình này.'; }
        const labels = {front:'Mặt trước',back:'Mặt sau','second-front':'Mặt trước người thứ hai','second-back':'Mặt sau người thứ hai'};
        for (const [side] of documents) {
            const row = document.createElement('li');
            row.dataset.uploadSide = side;
            row.textContent = `${labels[side]}: đang chờ`;
            stage.querySelector('ul').appendChild(row);
        }
        root.appendChild(stage);
        root.classList.add('booking-is-preparing-payment');
        stage.focus({preventScroll:true});
        stage.scrollIntoView({block:'nearest'});
        return stage;
    }

    function wrapBookingPost() {
        if (window.DeLongApi.__bookingCoreV2Wrapped) return;
        const originalPost = window.DeLongApi.post.bind(window.DeLongApi);
        window.DeLongApi.post = async function (url, data, headers, options) {
            if (!String(url).includes('/api/public/booking-requests') || String(url).includes('/identity-documents/') || String(url).includes('/complete'))
                return originalPost(url, data, headers, options);

            const validation = validateExtraFields();
            if (validation) throw new Error(validation);
            const controls=[...root.querySelectorAll('[data-booking-v2-fields] input, [data-booking-v2-fields] button, [data-booking-customer-name], [data-booking-customer-phone]')].map(element=>({element,disabled:element.disabled}));
            for(const item of controls)item.element.disabled=true;
            setProgress('Đang lưu thông tin đặt phòng…');
            try {
                const selectedDocuments = [['front',state.front],['back',state.back],...(state.guestCount>=3?[['second-front',state.secondFront],['second-back',state.secondBack]]:[])].filter(([,file])=>file);
                for (let i=0;i<selectedDocuments.length;i++) {
                    setProgress(`Đang xử lý ảnh CCCD (${i+1}/${selectedDocuments.length})…`);
                    const [side,file]=selectedDocuments[i];
                    await window.DeLongImageUpload.prepareFile(`/api/public/booking-requests/prepare/identity-documents/${side}`,file);
                }
                setProgress('Đang lưu thông tin đặt phòng…');
                await createPendingCustomerAccount(originalPost);
                const stagedSides = stagedSidesForSubmit(selectedDocuments);
                const payload = {
                    ...data,
                    customerEmail: state.email,
                    guestCount: state.guestCount,
                    policyAccepted: true,
                    completeAfterIdentityUpload: true,
                    policyVersion: Number(state.policy.policyVersion || 1),
                    hasIdentityFront: !!state.front || state.savedIdentity,
                    hasIdentityBack: !!state.back || state.savedIdentity,
                    hasSecondIdentityFront: !!state.secondFront,
                    hasSecondIdentityBack: !!state.secondBack,
                    identityStagingKey: stagedSides.length ? stagingKey : null,
                    identityStagedSides: stagedSides
                };
                const result = await withBookingTimeout(signal => originalPost(url, payload, headers, { signal }));
                const requestKey = headers?.['Idempotency-Key'] || headers?.['idempotency-key'] || '';
                if (result?.bookingId) markServerClaimed(result.bookingId, selectedDocuments, result.identitySides);
                if (result?.bookingId && requestKey && await handOffIdentity(result, selectedDocuments, requestKey)) return result;
                if (result?.bookingId && requestKey) {
                    const stage = showPaymentStage(selectedDocuments, Boolean(result.paymentUrl));
                    void warmPaymentQr(result).catch(()=>{});
                    const documents = selectedDocuments;
                    setProgress('Đang tải và lưu CCCD bảo mật…');
                    // One upload at a time: on a slow mobile uplink two parallel uploads share the same
                    // bandwidth (WebKit may even send them one after another), so the waiting upload got
                    // no progress for 30s and was aborted as "stalled" although the network was working.
                    await claimStagedIdentity(result.bookingId, documents, stage, headers, originalPost);
                    for (const [side,file] of documents) {
                        const row = stage.querySelector(`[data-upload-side="${side}"]`);
                        await uploadIdentity(result.bookingId,side,file,requestKey,message => {if(row)row.textContent=message;});
                        if(row)row.textContent='Đã lưu '+({'front':'mặt trước','back':'mặt sau','second-front':'mặt trước người thứ hai','second-back':'mặt sau người thứ hai'}[side]);
                    }
                    setProgress('Đang kiểm tra hoàn tất…');
                    stage.querySelector('[data-payment-stage-status]').textContent='Đang kiểm tra đủ giấy tờ để hoàn tất…';
                    try {
                        await withBookingTimeout(signal => originalPost(`/api/public/booking-requests/${encodeURIComponent(result.bookingId)}/complete${siteSlug ? `?siteSlug=${encodeURIComponent(siteSlug)}` : ''}`, {}, headers, { signal }));
                    } catch (error) {
                        if (error.problem?.type === 'booking_incomplete') uploadedIdentityFiles.delete(result.bookingId);
                        error.identityUploadFailed = true;
                        throw error;
                    }
                }
                return result;
            } finally { root.classList.remove('booking-is-preparing-payment');root.querySelector('[data-booking-payment-stage]')?.remove();for(const item of controls)if(item.element.isConnected)item.element.disabled=item.disabled;setProgress(''); }
        };
        window.DeLongApi.__bookingCoreV2Wrapped = true;
    }

    const observer = new MutationObserver(() => {
        const wrapper = root.querySelector('[data-booking-v2-fields]');
        if (!wrapper) {
            injectFields();
            return;
        }
        if (currentSelectionSignature() !== state.selectionSignature) updateGuestSummary(wrapper);
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') closePolicy(); });
    wrapBookingPost();
    DeLongApi.get(siteSlug ? `/api/public/customer-account/settings?siteSlug=${encodeURIComponent(siteSlug)}` : '/api/public/customer-account/settings')
        .then(settings => { state.accountSettings = settings; })
        .catch(() => { state.accountSettings = null; });
    DeLongApi.get(policyUrl)
        .then(policy => {
            state.policy = policy;
            state.guestCount = Math.max(1, Number(policy.includedGuests || 2));
            state.email = '';
            injectFields();
        })
        .catch(() => {
            state.policy = {
                publicMaxNights: 3,
                includedGuests: 2,
                extraGuestFeePerPerson: 100000,
                requireIdentityDocuments: false,
                policyTitle: 'Nội quy & Chính sách',
                policyText: 'Vui lòng liên hệ cơ sở để xem nội quy hiện hành.',
                policyVersion: 1,
                publicHoldMinutes: 0
            };
            injectFields();
        });
})();
