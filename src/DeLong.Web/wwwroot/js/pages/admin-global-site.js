
(function () {
    const root = document.getElementById('global-site-cms');
    if (!root || !window.Vue) return;
    const initial = JSON.parse(document.getElementById('global-site-cms-data')?.textContent || '{}');
    const { createApp, nextTick } = Vue;
    const sectionTypes = [
        { value: 'Hero', label: 'Hero / mở đầu' },
        { value: 'BranchGrid', label: 'Danh sách cơ sở' },
        { value: 'RoomGrid', label: 'Danh sách phòng' },
        { value: 'AvailabilitySearch', label: 'Kiểm tra phòng nhanh' },
        { value: 'AvailabilityCalendar', label: 'Lịch phòng trống V2' },
        { value: 'FeatureGrid', label: 'Nội dung + điểm nổi bật' },
        { value: 'Faq', label: 'Câu hỏi thường gặp (FAQ)' },
        { value: 'RichText', label: 'Nội dung tự do' },
        { value: 'Cta', label: 'Kêu gọi hành động' }
    ];
    function defaultContent(type) {
        if (type === 'Hero') return { eyebrow: 'KHÔNG GIAN LƯU TRÚ', title: '', body: '', primaryText: 'Xem tất cả phòng', primaryUrl: '/rooms', secondaryText: 'Khám phá các cơ sở', secondaryUrl: '/#co-so', imageUrl: '', imageUrl2: '', imageUrl3: '', slides: [] };
        if (type === 'Faq') return { eyebrow: 'HỎI ĐÁP', title: 'Câu hỏi thường gặp', items: [{ question: '', answer: '' }] };
        if (type === 'BranchGrid') return { eyebrow: 'CƠ SỞ', title: 'Chọn nơi bạn muốn ghé', propertyIds: [] };
        if (type === 'RoomGrid') return { eyebrow: 'PHÒNG', title: 'Một vài lựa chọn đang mở', mode: 'all', limit: 6, propertyQuotas: {}, roomIds: [] };
        if (type === 'AvailabilitySearch') return { title: 'Chọn cơ sở và ngày bạn muốn ghé' };
        if (type === 'AvailabilityCalendar') return { eyebrow: 'LỊCH PHÒNG', title: 'Xem phòng và khung giờ còn trống', days: 7 };
        if (type === 'FeatureGrid') return { eyebrow: '', title: '', body: '', items: [], imageUrl: '' };
        if (type === 'Cta') return { title: '', body: '', buttonText: 'Xem phòng', buttonUrl: '/rooms' };
        return { html: '<p>Nội dung mới</p>' };
    }
    function brandingForm(value) {
        const source = value || {};
        return {
            siteName: source.overrideSiteName || '',
            tagline: source.overrideTagline || '',
            logoUrl: source.overrideLogoUrl || '',
            faviconUrl: source.overrideFaviconUrl || '',
            ogImageUrl: source.overrideOgImageUrl || '',
            metaTitle: source.overrideMetaTitle || '',
            metaDescription: source.overrideMetaDescription || ''
        };
    }
    createApp({
        data() { return { sections: initial.sections || [], properties: initial.properties || [], rooms: initial.rooms || [], sectionTypes, brandingEffective: initial.branding || {}, branding: brandingForm(initial.branding), brandingSaving: false, brandingUploading: '', themeMode: initial.theme?.mode || 'standard', themeSaved: initial.theme?.mode || 'standard', themeSaving: false, customCss: initial.customCode?.css || '', customJs: initial.customCode?.js || '', customCodeSaved: { css: initial.customCode?.css || '', js: initial.customCode?.js || '' }, customCodeSaving: false, footerHtml: initial.footerHtml || '', footerHtmlSaved: initial.footerHtml || '', footerHtmlSaving: false, resetConfirm: false, resetting: false, palette: ['#5f8a8b', '#7d8f69', '#b5654f', '#6f6a8a', '#b88746', '#8c6a5a'], roomColors: Object.assign({}, initial.theme?.roomColors || {}), roomColorsDirty: false, roomColorsSaving: false, editor: { open: false, mode: 'create', id: null }, form: { type: 'Hero', name: '', variant: 'split', isVisible: true, content: defaultContent('Hero'), itemsText: '' }, saving: false, uploading: false, applyingPreset: false, sortable: null, toast: { show: false, type: 'success', message: '' } }; },
        computed: {
            footerHtmlDirty() { return this.footerHtml !== this.footerHtmlSaved; },
            customCodeDirty() { return this.customCss !== this.customCodeSaved.css || this.customJs !== this.customCodeSaved.js; },
            brandPreviewLogo() { return this.branding.logoUrl || this.brandingEffective.logoUrl || ''; },
            brandPreviewName() { return this.branding.siteName || this.brandingEffective.siteName || 'Cơ sở lưu trú'; },
            brandPreviewTagline() { return this.branding.tagline || this.brandingEffective.tagline || ''; }
        },
        mounted() { nextTick(() => { this.mountSortable(); this.openFromQuery(); }); },
        methods: {
            sectionTypeLabel(type) { return this.sectionTypes.find(x => x.value === type)?.label || type; },
            variantsFor(type) {
                if (type === 'Hero') return ['split', 'centered', 'image-full', 'booking-overlay', 'editorial'];
                if (type === 'BranchGrid') return ['grid-3', 'grid-2', 'editorial'];
                if (type === 'RoomGrid') return ['grid-3', 'grid-2', 'featured-first', 'editorial-cards', 'horizontal-scroll'];
                if (type === 'AvailabilitySearch') return ['booking-bar', 'card', 'minimal'];
                if (type === 'AvailabilityCalendar') return ['vertical'];
                if (type === 'FeatureGrid') return ['split', 'stacked', 'icon-grid', 'dark-band', 'editorial'];
                if (type === 'Faq') return ['accordion', 'two-column'];
                if (type === 'RichText') return ['narrow', 'wide', 'editorial'];
                if (type === 'Cta') return ['card', 'full-width', 'dark', 'offer'];
                return ['card', 'minimal'];
            },
            includes(list, id) { return Array.isArray(list) && list.some(x => String(x) === String(id)); },
            toggleArray(key, id) { const list = Array.isArray(this.form.content[key]) ? [...this.form.content[key]] : []; const i = list.findIndex(x => String(x) === String(id)); if (i >= 0) list.splice(i, 1); else list.push(id); this.form.content[key] = list; },
            normalizeContent(type, content) { const base = Object.assign(defaultContent(type), content || {}); if (type === 'Hero') base.slides = (Array.isArray(base.slides) ? base.slides : []).map(item => ({ url: String(item?.url || ''), alt: String(item?.alt || ''), focus: Number.isFinite(Number(item?.focus ?? 50)) ? Number(item?.focus ?? 50) : 50 })); if (type === 'BranchGrid' && !Array.isArray(base.propertyIds)) base.propertyIds = []; if (type === 'RoomGrid') { if (!Array.isArray(base.roomIds)) base.roomIds = []; if (!base.propertyQuotas || typeof base.propertyQuotas !== 'object' || Array.isArray(base.propertyQuotas)) base.propertyQuotas = {}; } if (type === 'Faq') { base.items = (Array.isArray(base.items) ? base.items : []).map(item => ({ question: String(item?.question || ''), answer: String(item?.answer || '') })); if (!base.items.length) base.items.push({ question: '', answer: '' }); } return base; },
            addFaqItem() { this.form.content.items.push({ question: '', answer: '' }); },
            removeFaqItem(index) { this.form.content.items.splice(index, 1); if (!this.form.content.items.length) this.form.content.items.push({ question: '', answer: '' }); },
            moveFaqItem(index, offset) { const items = this.form.content.items; const target = index + offset; if (target < 0 || target >= items.length) return; const [item] = items.splice(index, 1); items.splice(target, 0, item); },
            mountSortable() { if (!window.Sortable) return; if (this.sortable) this.sortable.destroy(); const el = document.getElementById('global-section-list'); if (!el) return; this.sortable = Sortable.create(el, { animation: 160, handle: '.home-drag-handle', ghostClass: 'dragging', onEnd: async e => { if (e.oldIndex === e.newIndex) return; const moved = this.sections.splice(e.oldIndex, 1)[0]; this.sections.splice(e.newIndex, 0, moved); try { await DeLongApi.put('/api/admin/site/global/sections/reorder', { ids: this.sections.map(x => x.id) }); this.notify('Đã cập nhật thứ tự.'); } catch (err) { this.notify(err.message || 'Không thể đổi thứ tự.', 'error'); } } }); },
            async saveFooterHtml() {
                if (this.footerHtmlSaving) return;
                this.footerHtmlSaving = true;
                try {
                    const saved = await DeLongApi.put('/api/admin/site/global/footer-html', { html: this.footerHtml });
                    this.footerHtml = this.footerHtmlSaved = saved?.html ?? '';
                    this.notify('Đã lưu chân trang.');
                } catch (err) { this.notify(err.message || 'Không thể lưu chân trang.', 'error'); }
                finally { this.footerHtmlSaving = false; }
            },
            async saveCustomCode() {
                if (this.customCodeSaving) return;
                this.customCodeSaving = true;
                try {
                    const saved = await DeLongApi.put('/api/admin/site/global/custom-code', { css: this.customCss, js: this.customJs });
                    this.customCss = saved?.css ?? this.customCss;
                    this.customJs = saved?.js ?? this.customJs;
                    this.customCodeSaved = { css: this.customCss, js: this.customJs };
                    this.notify('Đã lưu CSS/JS toàn website.');
                } catch (err) { this.notify(err.message || 'Không thể lưu CSS/JS toàn website.', 'error'); }
                finally { this.customCodeSaving = false; }
            },
            async saveTheme() {
                if (this.themeSaving) return;
                this.themeSaving = true;
                try {
                    const saved = await DeLongApi.put('/api/admin/site/global/theme', { mode: this.themeMode });
                    this.themeMode = this.themeSaved = saved?.mode || this.themeMode;
                    this.notify(this.themeMode === 'standard' ? 'Đã bật Giao diện chuẩn.' : 'Đã chuyển sang Tùy chỉnh tự do.');
                } catch (err) { this.notify(err.message || 'Không thể lưu chế độ giao diện.', 'error'); }
                finally { this.themeSaving = false; }
            },
            roomColorValue(room, index) { return this.roomColors[room.id] || this.palette[index % this.palette.length]; },
            setRoomColor(room, value) { this.roomColors = Object.assign({}, this.roomColors, { [room.id]: value }); this.roomColorsDirty = true; },
            clearRoomColor(room) { const next = Object.assign({}, this.roomColors); delete next[room.id]; this.roomColors = next; this.roomColorsDirty = true; },
            async saveRoomColors() {
                if (this.roomColorsSaving) return;
                this.roomColorsSaving = true;
                try {
                    const saved = await DeLongApi.put('/api/admin/site/global/theme', { roomColors: this.roomColors });
                    this.roomColors = Object.assign({}, saved?.roomColors || {});
                    this.roomColorsDirty = false;
                    this.notify('Đã lưu màu thẻ phòng.');
                } catch (err) { this.notify(err.message || 'Không thể lưu màu thẻ phòng.', 'error'); }
                finally { this.roomColorsSaving = false; }
            },
            async resetToStandard() {
                if (this.resetting) return;
                this.resetting = true;
                try {
                    const result = await DeLongApi.post('/api/admin/site/global/reset-standard', {});
                    const fresh = await DeLongApi.get('/api/admin/site/global');
                    this.sections = fresh?.sections || [];
                    this.themeMode = this.themeSaved = result?.theme?.mode || 'standard';
                    this.resetConfirm = false;
                    this.notify(`Đã khôi phục giao diện mặc định${result?.archived ? `; ${result.archived} khối cũ được ẩn` : ''}.`);
                    this.$nextTick(() => this.mountSortable());
                } catch (err) { this.notify(err.message || 'Không thể khôi phục giao diện mặc định.', 'error'); }
                finally { this.resetting = false; }
            },
            async saveBranding() {
                if (this.brandingSaving || this.brandingUploading) return;
                this.brandingSaving = true;
                try {
                    const saved = await DeLongApi.put('/api/admin/site/global/branding', this.branding);
                    this.brandingEffective = saved || {};
                    this.branding = brandingForm(saved);
                    this.notify('Đã lưu thương hiệu chung.');
                } catch (err) { this.notify(err.message || 'Không thể lưu thương hiệu chung.', 'error'); }
                finally { this.brandingSaving = false; }
            },
            async useInheritedBranding() {
                if (!window.confirm('Xóa toàn bộ giá trị ghi đè và dùng lại cấu hình của cơ sở duy nhất đang hoạt động?')) return;
                this.branding = { siteName: '', tagline: '', logoUrl: '', faviconUrl: '', ogImageUrl: '', metaTitle: '', metaDescription: '' };
                await this.saveBranding();
            },
            async uploadBrandAsset(kind, field, event) {
                const file = event.target.files?.[0]; event.target.value = '';
                if (!file || this.brandingUploading) return;
                const form = new FormData(); form.append('file', file);
                this.brandingUploading = kind;
                try {
                    const asset = await DeLongApi.postForm(`/api/admin/site/global/assets/${kind}`, form);
                    this.branding[field] = asset.url;
                    this.notify('Đã tải ảnh. Bấm Lưu thương hiệu chung để áp dụng.');
                } catch (err) { this.notify(err.message || 'Không thể tải ảnh.', 'error'); }
                finally { this.brandingUploading = ''; }
            },
            async uploadSectionImage(event, field = 'imageUrl') {
                const file = event.target.files?.[0]; event.target.value = '';
                if (!file || this.uploading) return;
                const form = new FormData(); form.append('file', file);
                this.uploading = true;
                try {
                    const asset = await DeLongApi.postForm('/api/admin/site/global/assets/section', form);
                    this.form.content[field] = asset.url;
                    this.notify('Đã tải ảnh. Lưu khối để áp dụng.');
                } catch (err) { this.notify(err.message || 'Không thể tải ảnh.', 'error'); }
                finally { this.uploading = false; }
            },
            async uploadHeroSlides(event) {
                const room = 12 - this.form.content.slides.length;
                const picked = Array.from(event.target.files || []); event.target.value = '';
                const files = picked.slice(0, Math.max(0, room));
                if (!files.length || this.uploading) return;
                const slides = this.form.content.slides;
                this.uploading = true;
                try {
                    for (const file of files) {
                        const form = new FormData(); form.append('file', file);
                        const asset = await DeLongApi.postForm('/api/admin/site/global/assets/section', form);
                        slides.push({ url: asset.url, alt: '', focus: 50 });
                    }
                    this.notify(picked.length > files.length ? 'Slide tối đa 12 ảnh, các ảnh dư chưa được tải. Lưu khối để áp dụng.' : 'Đã tải ảnh. Lưu khối để áp dụng.');
                } catch (err) { this.notify(err.message || 'Không thể tải ảnh.', 'error'); }
                finally { this.uploading = false; }
            },
            removeHeroSlide(index) { this.form.content.slides.splice(index, 1); },
            moveHeroSlide(index, offset) { const items = this.form.content.slides; const target = index + offset; if (target < 0 || target >= items.length) return; const [item] = items.splice(index, 1); items.splice(target, 0, item); },
            async applyHospitalityPreset() {
                if (this.applyingPreset || this.saving) return;
                if (!window.confirm('Áp dụng bố cục hospitality cho các khối hiện có? Nội dung chữ và ảnh được giữ nguyên; chỉ layout và thứ tự khối thay đổi.')) return;
                const variants = { Hero: 'split', AvailabilitySearch: 'booking-bar', FeatureGrid: 'split', RoomGrid: 'editorial-cards', BranchGrid: 'editorial', RichText: 'editorial', Cta: 'offer' };
                const priority = { Hero: 10, AvailabilitySearch: 20, FeatureGrid: 30, RoomGrid: 40, BranchGrid: 50, RichText: 60, Cta: 70 };
                this.applyingPreset = true;
                try {
                    for (const section of this.sections) {
                        const variant = variants[section.type] || section.variant;
                        if (variant === section.variant) continue;
                        const saved = await DeLongApi.put(`/api/admin/site/global/sections/${section.id}`, { type: section.type, name: section.name, variant, contentJson: section.contentJson || '{}', isVisible: section.isVisible });
                        Object.assign(section, saved);
                    }
                    this.sections.sort((a, b) => (priority[a.type] || 999) - (priority[b.type] || 999) || (a.sortOrder || 0) - (b.sortOrder || 0));
                    await DeLongApi.put('/api/admin/site/global/sections/reorder', { ids: this.sections.map(x => x.id) });
                    this.notify('Đã áp dụng bố cục khách sạn.');
                    nextTick(() => this.mountSortable());
                } catch (err) { this.notify(err.message || 'Không thể áp dụng bố cục khách sạn.', 'error'); }
                finally { this.applyingPreset = false; }
            },
            // Admin → Giao diện links here with ?edit=<Type>: open that block's content, or start one (hidden; the theme decides visibility).
            openFromQuery() {
                const type = new URLSearchParams(window.location.search).get('edit');
                if (!type || !sectionTypes.some(x => x.value === type)) return;
                const section = this.sections.find(x => x.type === type && x.isVisible) || this.sections.find(x => x.type === type);
                if (section) { this.openEdit(section); return; }
                this.openCreate();
                this.form.type = type;
                this.typeChanged();
                this.form.isVisible = false;
            },
            openCreate() { const type = 'Hero'; this.form = { type, name: '', variant: this.variantsFor(type)[0], isVisible: true, content: defaultContent(type), itemsText: '' }; this.editor = { open: true, mode: 'create', id: null }; },
            openEdit(section) { let content = {}; try { content = JSON.parse(section.contentJson || '{}'); } catch (_) {} this.form = { type: section.type, name: section.name, variant: section.variant, isVisible: section.isVisible, content: this.normalizeContent(section.type, content), itemsText: Array.isArray(content.items) ? content.items.join('\n') : '' }; this.editor = { open: true, mode: 'edit', id: section.id }; },
            closeEditor() { if (!this.saving) this.editor.open = false; },
            typeChanged() { const type = this.form.type; this.form.content = defaultContent(type); this.form.variant = this.variantsFor(type)[0]; this.form.itemsText = ''; },
            payload() { const content = Object.assign({}, this.form.content); if (this.form.type === 'FeatureGrid') content.items = this.form.itemsText.split('\n').map(x => x.trim()).filter(Boolean); if (this.form.type === 'Faq') content.items = (content.items || []).map(item => ({ question: item.question.trim(), answer: item.answer.trim() })).filter(item => item.question && item.answer); return { type: this.form.type, name: this.form.name, variant: this.form.variant, isVisible: this.form.isVisible, contentJson: JSON.stringify(content) }; },
            async saveSection() { if (this.saving) return; this.saving = true; try { const payload = this.payload(); const saved = this.editor.mode === 'create' ? await DeLongApi.post('/api/admin/site/global/sections', payload) : await DeLongApi.put(`/api/admin/site/global/sections/${this.editor.id}`, payload); if (this.editor.mode === 'create') this.sections.push(saved); else { const i = this.sections.findIndex(x => x.id === saved.id); if (i >= 0) this.sections.splice(i, 1, saved); } this.editor.open = false; this.notify('Đã lưu khối.'); nextTick(() => this.mountSortable()); } catch (err) { this.notify(err.message || 'Không thể lưu khối.', 'error'); } finally { this.saving = false; } },
            async toggleSection(section) { try { const saved = await DeLongApi.put(`/api/admin/site/global/sections/${section.id}`, { type: section.type, name: section.name, variant: section.variant, contentJson: section.contentJson || '{}', isVisible: !section.isVisible }); Object.assign(section, saved); } catch (err) { this.notify(err.message || 'Không thể đổi trạng thái.', 'error'); } },
            async deleteSection() { if (!this.editor.id || !window.confirm('Xóa khối này khỏi trang chủ chung?')) return; this.saving = true; try { await DeLongApi.delete(`/api/admin/site/global/sections/${this.editor.id}`); this.sections = this.sections.filter(x => x.id !== this.editor.id); this.editor.open = false; this.notify('Đã xóa khối.'); nextTick(() => this.mountSortable()); } catch (err) { this.notify(err.message || 'Không thể xóa khối.', 'error'); } finally { this.saving = false; } },
            notify(message, type = 'success') { this.toast = { show: true, message, type }; clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => { this.toast.show = false; }, 2800); }
        }
    }).mount(root);
})();
