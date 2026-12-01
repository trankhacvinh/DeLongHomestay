(function (global) {
    function firstValidationMessage(payload) {
        if (!payload || typeof payload !== 'object' || !payload.errors || typeof payload.errors !== 'object') return null;
        for (const value of Object.values(payload.errors)) {
            const items = Array.isArray(value) ? value : [value];
            for (const item of items) {
                if (typeof item === 'string' && item.trim()) return item.trim();
            }
        }
        return null;
    }

    async function request(url, options) {
        const config = Object.assign({ method: 'GET', credentials: 'same-origin' }, options || {});
        config.headers = Object.assign({ Accept: 'application/json' }, config.headers || {});

        if (config.body && !(config.body instanceof FormData)) {
            config.headers['Content-Type'] = 'application/json';
        }

        if (!['GET', 'HEAD', 'OPTIONS'].includes(config.method.toUpperCase())) {
            const token = document.querySelector('meta[name="csrf-token"]')?.content;
            if (token) config.headers['X-CSRF-TOKEN'] = token;
        }

        const response = await fetch(url, config);
        if (response.status === 204) return null;

        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        const isJson = contentType.includes('json');
        let payload;
        if (isJson) {
            try { payload = await response.json(); }
            catch (error) {
                if (error?.name === 'AbortError') throw error;
                payload = null;
            }
        } else {
            payload = await response.text();
        }

        if (!response.ok) {
            const objectPayload = payload && typeof payload === 'object' ? payload : null;
            const validationMessage = firstValidationMessage(objectPayload);
            const textPayload = typeof payload === 'string' ? payload.trim() : '';
            const safeTextPayload = textPayload && !/^\s*</.test(textPayload) && textPayload.length <= 1000
                ? textPayload
                : null;
            const message = objectPayload?.detail || validationMessage || objectPayload?.message || objectPayload?.title ||
                safeTextPayload || (response.status >= 500
                    ? `Máy chủ không thể xử lý yêu cầu (HTTP ${response.status}). Vui lòng thử lại hoặc kiểm tra log máy chủ.`
                    : `HTTP ${response.status}`);
            const error = new Error(message);
            error.status = response.status;
            error.problem = objectPayload;
            throw error;
        }
        return payload;
    }

    async function refreshAntiforgery() {
        const payload = await request('/api/antiforgery/token', { cache: 'no-store' });
        const token = payload?.token || '';
        let meta = document.querySelector('meta[name="csrf-token"]');
        if (!meta) {
            meta = document.createElement('meta');
            meta.name = 'csrf-token';
            document.head.appendChild(meta);
        }
        meta.content = token;
        return token;
    }

    global.DeLongApi = {
        get: (url, options) => request(url, { ...options, method: 'GET' }),
        post: (url, data, headers, options) => request(url, { ...options, method: 'POST', headers: headers || {}, body: JSON.stringify(data) }),
        postForm: async (url, formData, headers) => request(url, {
            method: 'POST', headers: headers || {},
            body: await global.DeLongImageUpload.prepareForm(url, formData)
        }),
        put: (url, data) => request(url, { method: 'PUT', body: JSON.stringify(data) }),
        patch: (url, data) => request(url, { method: 'PATCH', body: JSON.stringify(data) }),
        delete: (url) => request(url, { method: 'DELETE' }),
        refreshAntiforgery
    };

    const localHostnames = new Set(['localhost', '127.0.0.1', '::1']);
    const localAssetNonce = localHostnames.has(window.location.hostname.toLowerCase()) ? Date.now().toString(36) : '';

    function assetUrl(value) {
        if (!localAssetNonce) {
            // Lazy assets use fixed legacy version strings, not content hashes.
            const url = new URL(value, window.location.origin);
            url.searchParams.delete('v');
            return `${url.pathname}${url.search}`;
        }
        const separator = value.includes('?') ? '&' : '?';
        return `${value}${separator}dev=${localAssetNonce}`;
    }

    function appendStyle(marker, href) {
        if (document.querySelector(`link[${marker}]`)) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = assetUrl(href);
        link.setAttribute(marker, 'true');
        document.head.appendChild(link);
    }

    function appendScript(marker, src) {
        if (document.querySelector(`script[${marker}]`)) return;
        const script = document.createElement('script');
        script.src = assetUrl(src);
        script.async = false;
        script.setAttribute(marker, 'true');
        document.head.appendChild(script);
    }

    function afterWindowLoad(callback) {
        if (document.readyState === 'complete') setTimeout(callback, 0);
        else window.addEventListener('load', callback, { once: true });
    }

    function afterDomReady(callback) {
        if (document.readyState !== 'loading') setTimeout(callback, 0);
        else document.addEventListener('DOMContentLoaded', callback, { once: true });
    }

    if (document.body?.classList.contains('admin-body')) {
        if (!document.querySelector('link[data-admin-sidebar-quick-links]')) {
            const style = document.createElement('link');
            style.rel = 'stylesheet';
            style.href = assetUrl('/css/admin-sidebar-quick-links.css?v=20260818-1');
            style.dataset.adminSidebarQuickLinks = 'true';
            document.head.appendChild(style);
        }
        if (!document.querySelector('script[data-admin-sidebar-quick-links]')) {
            const script = document.createElement('script');
            script.src = assetUrl('/js/core/admin-sidebar-quick-links.js?v=20260820-1');
            script.async = false;
            script.dataset.adminSidebarQuickLinks = 'true';
            document.head.appendChild(script);
        }
        appendStyle('data-booking-core-v2', '/css/booking-core-v2.css?v=20261201-1');
        appendStyle('data-admin-booking-guest-details', '/css/admin-booking-guest-details.css?v=20260819-4');
        afterWindowLoad(() => {
            appendScript('data-admin-booking-policy', '/js/pages/admin-booking-policy.js?v=20261201-1');
            const calendarV2Root = document.getElementById('calendar-page');
            if (calendarV2Root?.dataset.calendarV2Page === 'true') {
                appendStyle('data-admin-calendar-v2', '/css/admin-calendar-v2.css?v=20260820-2');
                appendScript('data-admin-calendar-v2', '/js/pages/admin-calendar-v2.js?v=20260820-2');
            }
        });
    }

    if (document.body?.classList.contains('public-body')) {
        function addStyle(marker, href) { appendStyle(marker, href); }
        function addScript(marker, src) { appendScript(marker, src); }

        // The booking form inside the calendar modal (body.public-embedded-page) has no header, footer or
        // custom page rows, so it skips their styles/runtimes and the site-shell API call they make.
        const embeddedPage = document.body.classList.contains('public-embedded-page');
        if (!embeddedPage) {
            addStyle('data-public-row-responsive', '/css/public-row-responsive.css?v=20260817-1');
            addStyle('data-public-row-templates', '/css/public-row-templates.css?v=20260817-1');
            addStyle('data-public-row-advanced-elements', '/css/public-row-advanced-elements.css?v=20260818-1');
            addStyle('data-public-custom-pages', '/css/public-custom-pages.css?v=20260818-1');
        }
        addStyle('data-booking-core-v2', '/css/booking-core-v2.css?v=20261201-1');

        // Standard theme (body.dl-theme-standard): the built-in design wins, so the header/footer designer
        // colours/rows and the per-element font-size runtime are not applied. Navigation labels still are.
        const standardTheme = document.body.classList.contains('dl-theme-standard');
        if (!embeddedPage) {
            addScript('data-public-shell-runtime', '/js/pages/public-shell-runtime.js?v=20261116-1');
            if (!standardTheme) addScript('data-public-shell-designer-runtime', '/js/pages/public-shell-designer-runtime.js?v=20260818-1');
            addScript('data-public-row-advanced-runtime', '/js/pages/public-row-advanced-runtime.js?v=20260818-1');
        }
        if (!standardTheme) addScript('data-public-visual-typography-runtime', '/js/pages/public-visual-typography-runtime.js?v=20260818-1');

        if (document.body.classList.contains('public-editor-enabled')) {
            addStyle('data-public-row-builder', '/css/public-row-builder.css?v=20260817-2');
            addStyle('data-public-row-responsive-preview', '/css/public-row-responsive-preview.css?v=20260817-1');
            addStyle('data-public-editor-enhancements', '/css/public-visual-editor-enhancements.css?v=20260817-2');
            addStyle('data-public-global-gallery-picker', '/css/public-global-gallery-picker.css?v=20260817-2');
            addStyle('data-public-contextual-editor', '/css/public-contextual-editor.css?v=20260817-1');
            addStyle('data-public-contextual-shell-rates', '/css/public-contextual-shell-rates.css?v=20260817-2');
            addStyle('data-public-shell-link-picker', '/css/public-shell-link-picker.css?v=20260817-3');
            addStyle('data-public-gallery-studio', '/css/public-gallery-studio.css?v=20260817-1');
            addStyle('data-public-contextual-content-cards', '/css/public-contextual-content-cards.css?v=20260817-1');
            addStyle('data-public-inline-editor', '/css/public-inline-editor.css?v=20260818-2');
            addStyle('data-public-row-inline', '/css/public-row-inline-editor.css?v=20260818-2');
            addStyle('data-public-row-basic-elements-fix', '/css/public-row-basic-elements-fix.css?v=20260818-1');
            addStyle('data-public-media-library', '/css/public-media-library.css?v=20260818-2');
            addStyle('data-public-toolbar-compact', '/css/public-toolbar-compact.css?v=20260818-1');
            addStyle('data-public-header-footer-designer', '/css/public-header-footer-designer.css?v=20260818-1');
            addStyle('data-public-footer-inline-editor', '/css/public-footer-inline-editor.css?v=20260818-2');
            addStyle('data-public-custom-page-element-style', '/css/public-custom-page-element-style.css?v=20260818-3');
            addStyle('data-public-editor-stabilization', '/css/public-editor-stabilization.css?v=20260818-1');

            addScript('data-public-rich-editor', '/js/pages/public-rich-editor.js?v=20260817-3');
            addScript('data-public-editorial-order', '/js/pages/public-editorial-order.js?v=20260817-2');
            addScript('data-public-visual-editor', '/js/pages/public-visual-editor-v2.js?v=20260818-2');
            addScript('data-public-editor-enhancements', '/js/pages/public-visual-editor-enhancements.js?v=20260817-5');
            addScript('data-public-global-editorial-source', '/js/pages/public-global-editorial-source.js?v=20260817-1');
            addScript('data-public-row-editor', '/js/pages/public-visual-row-builder-v4.js?v=20260818-2');
            addScript('data-public-row-templates', '/js/pages/public-visual-row-templates.js?v=20260817-1');
            addScript('data-public-contextual-editor', '/js/pages/public-contextual-editor.js?v=20260817-1');
            addScript('data-public-contextual-shell-rates', '/js/pages/public-contextual-shell-rates.js?v=20260817-2');
            addScript('data-public-shell-link-picker', '/js/pages/public-shell-link-picker.js?v=20260818-2');
            addScript('data-public-gallery-studio', '/js/pages/public-gallery-studio.js?v=20260817-1');
            addScript('data-public-contextual-content-cards', '/js/pages/public-contextual-content-cards.js?v=20260817-1');
            addScript('data-public-inline-stale-guard', '/js/pages/public-inline-stale-guard.js?v=20260818-2');
            addScript('data-public-row-inline-core', '/js/pages/public-row-inline-core.js?v=20260818-2');
            addScript('data-public-row-inline-ui', '/js/pages/public-row-inline-ui.js?v=20260818-1');
            addScript('data-public-row-basic-elements-fix', '/js/pages/public-row-basic-elements-fix.js?v=20260818-1');
            addScript('data-public-row-inline-bindings', '/js/pages/public-row-inline-bindings.js?v=20260818-1');
            addScript('data-public-row-advanced-elements', '/js/pages/public-row-advanced-elements.js?v=20260818-1');
            addScript('data-public-media-library', '/js/pages/public-media-library.js?v=20260818-2');
            addScript('data-public-inline-editor', '/js/pages/public-inline-editor.js?v=20260818-3');
            addScript('data-public-custom-page-element-style', '/js/pages/public-custom-page-element-style.js?v=20260818-3');
            addScript('data-public-toolbar-compact', '/js/pages/public-toolbar-compact.js?v=20260818-1');
            addScript('data-public-header-footer-designer', '/js/pages/public-header-footer-designer.js?v=20260818-1');
            addScript('data-public-footer-inline-editor', '/js/pages/public-footer-inline-editor.js?v=20260818-1');
        }
        afterDomReady(() => {
            if (document.getElementById('public-booking-page'))
                addScript('data-public-booking-core-v2', '/js/pages/public-booking-core-v2.js?v=20260819-5');
            if (document.querySelector('.public-room-page')) {
                addStyle('data-public-room-availability', '/css/public-room-availability.css?v=20260820-1');
                addScript('data-public-room-availability', '/js/pages/public-room-availability.js?v=20260820-1');
            }
        });
    }
})(window);
