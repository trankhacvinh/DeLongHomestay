/*
 * Theme 8 · Thế giới. GSAP + ScrollTrigger (vendored), all optional: without them, or under reduced motion, the
 * page is a still, readable page and the gallery and price board still work.
 *  1. hero: room photos take turns, the title rises letter by letter, layers move at their own depth with the
 *     pointer and the scroll (data-t8-depth: negative = behind, positive = in front, sharper blur further out);
 *  2. headings wipe in, short texts rise in, once;
 *  3. rooms ride sideways while pinned on wide screens; a photo opens the room's own photos full screen;
 *  4. the film plays by itself while on screen (cuts, push-ins, a timecode), and grows to the full screen;
 *  5. the price board runs the total up as slots are picked;
 *  6. the closing button leans toward the pointer.
 * Booking scripts are shared and untouched.
 */
(function () {
    "use strict";
    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var fine = window.matchMedia("(hover: hover) and (min-width: 901px)").matches;
    var gsap = window.gsap, ST = window.ScrollTrigger;
    var anim = !reduce && !!gsap;
    function $(s, r) { return (r || document).querySelector(s); }
    function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
    function money(v) { return Math.round(v).toLocaleString("vi-VN"); }
    function parse(json, fallback) { try { return JSON.parse(json); } catch (e) { return fallback; } }

    /* ---------- Hero ---------- */
    function splitTitle(h1) {
        // Wrap words then letters, keeping the <em> accent; the text itself is unchanged for screen readers.
        h1.setAttribute("aria-label", h1.textContent.replace(/\s+/g, " ").trim());
        $$("*", h1).concat([h1]).forEach(function (el) {
            Array.prototype.slice.call(el.childNodes).forEach(function (node) {
                if (node.nodeType !== 3 || !node.textContent.trim()) return;
                var frag = document.createDocumentFragment();
                node.textContent.split(/(\s+)/).forEach(function (part) {
                    if (!part) return;
                    if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(" ")); return; }
                    var w = document.createElement("span"); w.className = "t8-w"; w.setAttribute("aria-hidden", "true");
                    Array.from(part).forEach(function (ch) { var c = document.createElement("span"); c.className = "t8-c"; c.textContent = ch; w.appendChild(c); });
                    frag.appendChild(w);
                });
                el.replaceChild(frag, node);
            });
        });
    }

    function hero(root) {
        var slides = $$("[data-t8-slide]", root), now = $("[data-t8-now]", root), bar = $("[data-t8-bar]", root);
        var h1 = $("[data-t8-split]", root);
        if (!reduce && slides.length > 1) {
            var i = 0, timer = 0, dwell = 5600;
            var show = function () {
                slides[i].classList.remove("is-on");
                i = (i + 1) % slides.length;
                var next = slides[i], img = $("img", next);
                if (img && img.loading === "lazy") img.loading = "eager";
                next.classList.add("is-on");
                if (now && next.dataset.name) now.textContent = next.dataset.name;
                run();
            };
            var run = function () {
                clearTimeout(timer);
                if (bar && gsap) gsap.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: dwell / 1000, ease: "none" });
                timer = setTimeout(show, dwell);
            };
            // Pause while the hero is off screen or the tab is hidden.
            new IntersectionObserver(function (en) { if (en[0].isIntersecting) run(); else clearTimeout(timer); }).observe(root);
            document.addEventListener("visibilitychange", function () { if (document.hidden) clearTimeout(timer); else run(); });
        }
        if (!anim) return;
        // The CSS opening runs once a visit; the copy waits for the arch to open.
        var loader = $(".t8-loader", root), wait = loader && getComputedStyle(loader).display !== "none" ? 2.6 : 0;
        if (h1) {
            splitTitle(h1);
            gsap.from($$(".t8-c", h1), { yPercent: 115, rotate: 5, duration: 1.1, ease: "expo.out", stagger: 0.022, delay: wait + 0.15 });
        }
        gsap.from($$("[data-t8-rise]", root), { y: 26, autoAlpha: 0, duration: 0.9, ease: "power3.out", stagger: 0.1, delay: wait + 0.6 });
        gsap.from($$("img", $(".t8-hero-media", root)), { scale: 1.3, duration: 2.6, ease: "expo.out", delay: wait ? 2 : 0 });
        gsap.from($$(".t8-arch, .t8-bokeh", root), { y: 140, autoAlpha: 0, duration: 1.8, ease: "expo.out", stagger: 0.12, delay: wait + 0.3 });

        // Pointer depth: each layer follows the pointer by its own amount.
        var layers = $$("[data-t8-depth]", root).map(function (el) {
            var d = parseFloat(el.dataset.t8Depth) || 0;
            return { d: d, x: gsap.quickTo(el, "x", { duration: 1.1, ease: "power3" }), y: gsap.quickTo(el, "y", { duration: 1.1, ease: "power3" }) };
        });
        if (fine) root.addEventListener("pointermove", function (e) {
            var r = root.getBoundingClientRect(), nx = (e.clientX - r.left) / r.width - 0.5, ny = (e.clientY - r.top) / r.height - 0.5;
            layers.forEach(function (l) { l.x(nx * l.d * 160); l.y(ny * l.d * 100); });
        });
        // Scroll depth: leaving the hero, the photo sinks and softens, the copy lifts, the front layers fly past.
        if (ST) {
            var tl = gsap.timeline({ scrollTrigger: { trigger: root, start: "top top", end: "bottom top", scrub: true } });
            tl.to($(".t8-hero-media", root), { yPercent: 14, scale: 1.06, filter: "blur(6px)", ease: "none" }, 0)
              .to($(".t8-hero-copy", root), { yPercent: -28, autoAlpha: 0, ease: "none" }, 0)
              .to($$(".t8-arch-a, .t8-bokeh-front", root), { yPercent: -90, ease: "none" }, 0)
              .to($(".t8-arch-b", root), { yPercent: -140, filter: "blur(14px)", ease: "none" }, 0);
        }
    }

    /* ---------- Reveals and depth outside the hero ---------- */
    function reveals() {
        $$("[data-t8-reveal]").forEach(function (el) {
            if (el.closest("[data-t8-hero]")) return;
            gsap.fromTo(el, { clipPath: "inset(0 0 100% 0)", y: 60 }, { clipPath: "inset(0 0 -20% 0)", y: 0, duration: 1.2, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 88%", once: true } });
        });
        $$("[data-t8-rise]").forEach(function (el) {
            if (el.closest("[data-t8-hero]")) return;
            gsap.from(el, { y: 28, autoAlpha: 0, duration: 0.9, ease: "power3.out", scrollTrigger: { trigger: el, start: "top 90%", once: true } });
        });
        $$("[data-t8-depth]").forEach(function (el) {
            if (el.closest("[data-t8-hero]")) return;
            var d = parseFloat(el.dataset.t8Depth) || 0, host = el.parentElement;
            gsap.fromTo(el, { y: d * 300 }, { y: d * -300, ease: "none", scrollTrigger: { trigger: host, start: "top bottom", end: "bottom top", scrub: true } });
        });
    }

    /* ---------- Rooms ---------- */
    function rooms(section) {
        if (!anim || !ST) return;
        var track = $("[data-t8-track]", section), pin = $(".t8-rooms-pin", section);
        gsap.from($$(".t8-room", section), { y: 80, autoAlpha: 0, duration: 1, ease: "expo.out", stagger: 0.08, scrollTrigger: { trigger: pin, start: "top 80%", once: true } });
        gsap.matchMedia().add("(min-width: 901px)", function () {
            var dist = function () { return Math.max(0, track.scrollWidth - window.innerWidth); };
            gsap.to(track, { x: function () { return -dist(); }, ease: "none",
                scrollTrigger: { trigger: pin, start: "top top", end: function () { return "+=" + dist(); }, pin: true, scrub: 1, invalidateOnRefresh: true } });
            $$(".t8-room-photo img", section).forEach(function (img) {
                gsap.fromTo(img, { xPercent: -6, scale: 1.14 }, { xPercent: 6, scale: 1.14, ease: "none",
                    scrollTrigger: { trigger: pin, start: "top top", end: function () { return "+=" + dist(); }, scrub: true } });
            });
        });
    }

    /* ---------- Gallery: the room's own photos, full screen ---------- */
    function gallery() {
        var dialog = $("[data-t8-gallery-dialog]");
        if (!dialog || typeof dialog.showModal !== "function") return;
        var stage = $("[data-t8-g-stage]", dialog), thumbs = $("[data-t8-g-thumbs]", dialog), count = $("[data-t8-g-count]", dialog);
        var title = $("[data-t8-g-title]", dialog), big = $("[data-t8-g-bigtitle]", dialog), book = $("[data-t8-g-book]", dialog);
        var photos = [], at = 0, opener = null;
        function pad(n) { return String(n).padStart(2, "0"); }
        function go(n, dir) {
            if (!photos.length) return;
            at = (n + photos.length) % photos.length;
            var img = document.createElement("img");
            img.src = photos[at]; img.alt = (title.textContent || "") + ", ảnh " + (at + 1);
            var old = $$("img", stage);
            stage.appendChild(img);
            if (anim) {
                var from = dir < 0 ? "inset(0 100% 0 0)" : "inset(0 0 0 100%)";
                gsap.fromTo(img, { clipPath: from, scale: 1.08 }, { clipPath: "inset(0 0% 0 0%)", scale: 1, duration: 0.9, ease: "expo.inOut",
                    onComplete: function () { old.forEach(function (o) { o.remove(); }); } });
                gsap.to(old, { xPercent: dir < 0 ? 12 : -12, autoAlpha: 0.2, duration: 0.9, ease: "expo.inOut" });
            } else old.forEach(function (o) { o.remove(); });
            count.textContent = pad(at + 1) + " / " + pad(photos.length);
            $$("button", thumbs).forEach(function (b, k) { b.setAttribute("aria-current", k === at ? "true" : "false"); if (k === at) b.scrollIntoView({ block: "nearest", inline: "center" }); });
            // Warm the next photo so arrows feel instant.
            var pre = new Image(); pre.src = photos[(at + 1) % photos.length];
        }
        function open(btn) {
            photos = parse(btn.dataset.t8Gallery, []);
            if (!photos.length) return;
            opener = btn;
            title.textContent = big.textContent = btn.dataset.t8GalleryTitle || "";
            if (book && btn.dataset.t8GalleryBook) book.href = btn.dataset.t8GalleryBook;
            thumbs.innerHTML = "";
            photos.forEach(function (src, k) {
                var b = document.createElement("button"); b.type = "button"; b.setAttribute("aria-label", "Ảnh " + (k + 1));
                var t = document.createElement("img"); t.src = src; t.alt = ""; t.loading = "lazy"; b.appendChild(t);
                b.addEventListener("click", function () { go(k, k < at ? -1 : 1); });
                thumbs.appendChild(b);
            });
            stage.innerHTML = "";
            dialog.showModal();
            document.documentElement.style.overflow = "hidden";
            if (anim) {
                gsap.fromTo(dialog, { clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(150% at 50% 50%)", duration: 0.9, ease: "expo.inOut" });
                gsap.fromTo(big, { yPercent: 40, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 1.4, ease: "expo.out", delay: 0.2 });
                gsap.from($$("button", thumbs), { y: 30, autoAlpha: 0, stagger: 0.03, duration: 0.6, ease: "power3.out", delay: 0.4 });
            }
            go(0, 1);
        }
        function close() {
            var done = function () { dialog.close(); };
            if (anim) gsap.to(dialog, { clipPath: "circle(0% at 50% 50%)", duration: 0.6, ease: "expo.in", onComplete: done }); else done();
        }
        dialog.addEventListener("close", function () { document.documentElement.style.overflow = ""; stage.innerHTML = ""; if (opener) opener.focus(); });
        dialog.addEventListener("cancel", function (e) { e.preventDefault(); close(); });
        $("[data-t8-g-close]", dialog).addEventListener("click", close);
        $("[data-t8-g-prev]", dialog).addEventListener("click", function () { go(at - 1, -1); });
        $("[data-t8-g-next]", dialog).addEventListener("click", function () { go(at + 1, 1); });
        dialog.addEventListener("keydown", function (e) {
            if (e.key === "ArrowRight") { e.preventDefault(); go(at + 1, 1); }
            if (e.key === "ArrowLeft") { e.preventDefault(); go(at - 1, -1); }
        });
        var sx = null;
        stage.addEventListener("pointerdown", function (e) { sx = e.clientX; });
        stage.addEventListener("pointerup", function (e) { if (sx === null) return; var dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 40) go(at + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1); });
        document.addEventListener("click", function (e) { var b = e.target.closest("[data-t8-gallery]"); if (b) { e.preventDefault(); open(b); } });
    }

    /* ---------- The film ---------- */
    function film(section) {
        var frame = $("[data-t8-film-frame]", section), shots = $$("[data-t8-shot]", section), word = $("[data-t8-word]", section);
        var lines = $$("[data-t8-line]", section).map(function (li) { return li.textContent.trim(); });
        var tc = $("[data-t8-tc]", section), pauseBtn = $("[data-t8-film-pause]", section);
        if (!shots.length) return;
        if (reduce) { if (pauseBtn) pauseBtn.hidden = true; return; }
        var at = 0, timer = 0, visible = false, paused = false, started = 0, raf = 0, cut = 2600;
        function shot(n) {
            var prev = shots[at]; at = n % shots.length;
            var next = shots[at];
            if (next.loading === "lazy") next.loading = "eager";
            prev.classList.remove("is-on"); next.classList.add("is-on");
            if (gsap) {
                gsap.fromTo(next, { scale: 1.16, xPercent: at % 2 ? 3 : -3 }, { scale: 1, xPercent: 0, duration: cut / 1000 + 0.6, ease: "none" });
                if (word && lines.length) {
                    word.textContent = lines[at % lines.length];
                    gsap.fromTo(word, { autoAlpha: 0, letterSpacing: "0.3em", filter: "blur(12px)" }, { autoAlpha: 1, letterSpacing: "0em", filter: "blur(0px)", duration: 0.9, ease: "expo.out" });
                    gsap.to(word, { autoAlpha: 0, duration: 0.4, delay: cut / 1000 - 0.7 });
                }
            } else if (word && lines.length) word.textContent = lines[at % lines.length];
        }
        function tick() {
            if (!visible || paused) { raf = 0; return; }
            var s = (performance.now() - started) / 1000, f = Math.floor((s % 1) * 24);
            tc.textContent = [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].map(function (n) { return String(n).padStart(2, "0"); }).join(":") + ":" + String(f).padStart(2, "0");
            raf = requestAnimationFrame(tick);
        }
        function play() {
            clearInterval(timer);
            if (!visible || paused || document.hidden) return;
            if (!started) started = performance.now();
            timer = setInterval(function () { shot(at + 1); }, cut);
            if (!raf && tc) raf = requestAnimationFrame(tick);
        }
        new IntersectionObserver(function (en) { visible = en[0].isIntersecting; if (visible) { if (!started) shot(0); play(); } else clearInterval(timer); }, { threshold: 0.25 }).observe(frame);
        document.addEventListener("visibilitychange", play);
        if (pauseBtn) pauseBtn.addEventListener("click", function () {
            paused = !paused;
            pauseBtn.setAttribute("aria-pressed", String(paused));
            pauseBtn.setAttribute("aria-label", paused ? "Phát thước phim" : "Tạm dừng thước phim");
            pauseBtn.textContent = paused ? "▶" : "❚❚";
            if (paused) clearInterval(timer); else play();
        });
        // Wide screens: the frame opens from a rounded card to the full screen, the black bars close in.
        if (anim && ST) gsap.matchMedia().add("(min-width: 901px)", function () {
            gsap.fromTo(frame, { width: Math.min(1240, window.innerWidth - 40), borderRadius: 28, "--t8-bar": "0px" },
                { width: function () { return window.innerWidth; }, borderRadius: 0, "--t8-bar": "56px", ease: "none",
                  scrollTrigger: { trigger: frame, start: "top 85%", end: "top 10%", scrub: true, invalidateOnRefresh: true } });
        });
    }

    /* ---------- Price board ---------- */
    function prices(root) {
        var data = parse(root.dataset.t8Price, []);
        if (!data.length) return;
        var roomsBox = $("[data-t8-price-rooms]", root), slotsBox = $("[data-t8-price-slots]", root);
        var sumEl = $("[data-t8-price-sum]", root), note = $("[data-t8-price-note]", root);
        var room = 0, picked = [], shown = 0;
        data.forEach(function (r, k) {
            var b = document.createElement("button"); b.type = "button"; b.className = "t8-chip"; b.textContent = r.n;
            b.setAttribute("aria-pressed", String(k === 0));
            b.addEventListener("click", function () { room = k; picked = [0]; $$(".t8-chip", roomsBox).forEach(function (x, j) { x.setAttribute("aria-pressed", String(j === k)); }); drawSlots(); total(); });
            roomsBox.appendChild(b);
        });
        function drawSlots() {
            slotsBox.innerHTML = "";
            data[room].rates.forEach(function (r, k) {
                var b = document.createElement("button"); b.type = "button"; b.className = "t8-slot";
                b.setAttribute("aria-pressed", String(picked.indexOf(k) >= 0));
                b.innerHTML = "<small></small><div><b></b><span></span></div>";
                b.querySelector("small").textContent = r.t; b.querySelector("b").textContent = r.n; b.querySelector("span").textContent = money(r.p) + "đ";
                b.addEventListener("click", function () {
                    var i = picked.indexOf(k); if (i >= 0) picked.splice(i, 1); else picked.push(k);
                    b.setAttribute("aria-pressed", String(i < 0)); total();
                });
                slotsBox.appendChild(b);
            });
        }
        function total() {
            var rates = data[room].rates, sum = picked.reduce(function (a, k) { return a + (rates[k] ? rates[k].p : 0); }, 0), n = picked.length;
            note.innerHTML = n >= 3
                ? "Cộng giá lẻ của " + n + " khung. <b>Từ 3 khung được tính giá gói</b>, giá cuối hiện trên lịch phòng."
                : n ? n + " khung, cộng giá từng khung." : "Chọn một hoặc nhiều khung giờ.";
            if (anim) { var o = { v: shown }; gsap.to(o, { v: sum, duration: 0.8, ease: "power3.out", onUpdate: function () { sumEl.textContent = money(o.v); } }); }
            else sumEl.textContent = money(sum);
            shown = sum;
        }
        picked = [0];
        drawSlots(); total();
    }


    /* ---------- Room names: leaning and speeding with the scroll ---------- */
    function marquee(track) {
        var lean = gsap.quickTo(track, "skewX", { duration: 0.4, ease: "power3" });
        ST.create({ trigger: track.parentElement, start: "top bottom", end: "bottom top",
            onUpdate: function (st) { var v = st.getVelocity() / 300; lean(Math.max(-12, Math.min(12, -v * 2))); track.style.animationDuration = Math.max(10, 46 - Math.min(Math.abs(v), 6) * 6) + "s"; } });
        ST.addEventListener("scrollEnd", function () { lean(0); track.style.animationDuration = ""; });
    }

    /* ---------- Doorway: the arch opens to the whole screen ---------- */
    function door(section) {
        var arch = $(".t8-door-arch", section), img = $("img", arch), txt = $(".t8-door-txt", section);
        var mm = gsap.matchMedia();
        mm.add("(min-width: 901px)", function () {
            gsap.timeline({ scrollTrigger: { trigger: section, start: "top top", end: "+=150%", scrub: 1, pin: true } })
                .to($(".t8-door-l", section), { xPercent: -60, autoAlpha: 0 }, 0).to($(".t8-door-r", section), { xPercent: 60, autoAlpha: 0 }, 0)
                .to(arch, { width: "100vw", height: "100vh", borderRadius: 0, ease: "power2.in" }, 0)
                .to(img, { scale: 1 }, 0)
                .fromTo(txt, { autoAlpha: 0, y: 60 }, { autoAlpha: 1, y: 0 }, 0.55);
        });
        mm.add("(max-width: 900px)", function () {
            gsap.timeline({ scrollTrigger: { trigger: section, start: "top 70%", end: "bottom 40%", scrub: 1 } })
                .to(arch, { width: "100vw", height: "100svh", borderRadius: 0 }, 0).to(img, { scale: 1 }, 0)
                .fromTo(txt, { autoAlpha: 0 }, { autoAlpha: 1 }, 0.5);
        });
    }

    /* ---------- Room index: branch tabs, the photo that follows the pointer ---------- */
    function roomIndex(root) {
        $$("[data-t8-tab]", root).forEach(function (tab) {
            tab.addEventListener("click", function () {
                $$("[data-t8-tab]", root).forEach(function (t) { t.setAttribute("aria-pressed", String(t === tab)); });
                $$("[data-t8-list]", root).forEach(function (l) { l.hidden = l.dataset.t8List !== tab.dataset.t8Tab; });
                if (anim) gsap.from($$("[data-t8-list='" + tab.dataset.t8Tab + "'] li", root), { y: 26, autoAlpha: 0, stagger: 0.04, duration: 0.6, ease: "power3.out" });
            });
        });
        var flt = $("[data-t8-float]");
        if (!flt || !fine || !anim) return;
        var x = gsap.quickTo(flt, "x", { duration: 0.6, ease: "power3" }), y = gsap.quickTo(flt, "y", { duration: 0.6, ease: "power3" });
        gsap.set(flt, { xPercent: -50, yPercent: -50 });
        window.addEventListener("pointermove", function (e) { x(e.clientX); y(e.clientY); });
        $$("[data-t8-img]", root).forEach(function (a) {
            a.addEventListener("mouseenter", function () {
                if (!a.dataset.t8Img) return;
                var img = document.createElement("img"); img.src = a.dataset.t8Img; img.alt = "";
                flt.replaceChildren(img);
                gsap.to(flt, { autoAlpha: 1, scale: 1, duration: 0.5, ease: "power3.out" });
            });
            a.addEventListener("mouseleave", function () { gsap.to(flt, { autoAlpha: 0, scale: 0.6, duration: 0.4 }); });
        });
    }

    function magnet(el) {
        if (!fine || !anim) return;
        el.addEventListener("pointermove", function (e) { var r = el.getBoundingClientRect(); gsap.to(el, { x: (e.clientX - r.left - r.width / 2) * 0.35, y: (e.clientY - r.top - r.height / 2) * 0.35, duration: 0.4 }); });
        el.addEventListener("pointerleave", function () { gsap.to(el, { x: 0, y: 0, duration: 0.8, ease: "elastic.out(1, .4)" }); });
    }

    function init() {
        // The hero fills what the shared header leaves of the first screen, whatever its height on this device.
        var header = $(".public-site-header");
        var fit = function () { if (header) document.body.style.setProperty("--t8-header", header.offsetHeight + "px"); };
        fit(); window.addEventListener("resize", fit);
        // The opening plays once a visit.
        try { if (sessionStorage.getItem("t8-seen")) document.body.classList.add("t8-seen"); else sessionStorage.setItem("t8-seen", "1"); } catch (e) { }
        if (anim && ST) gsap.registerPlugin(ST);
        $$("[data-t8-hero]").forEach(hero);
        gallery();
        $$("[data-t8-film]").forEach(film);
        $$("[data-t8-price]").forEach(prices);
        $$("[data-t8-index]").forEach(roomIndex);
        if (anim && ST) {
            reveals();
            $$("[data-t8-rooms]").forEach(rooms);
            $$("[data-t8-marquee]").forEach(marquee);
            $$("[data-t8-door]").forEach(door);
        }
        $$("[data-t8-magnet]").forEach(magnet);
        if (anim && ST) window.addEventListener("load", function () { ST.refresh(); });
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
