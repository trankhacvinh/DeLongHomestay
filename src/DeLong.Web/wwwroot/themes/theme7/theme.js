/*
 * Theme 7 · Mềm mại. No libraries. Blocks that start below the fold fade in once as they scroll into view; what the
 * guest sees first is never hidden. Leaf shadows and the lamp glow are plain CSS animations.
 * The hero slideshow changes photo every few seconds and rests while hovered, focused, off screen or in a hidden tab.
 * Reduced motion: nothing is hidden or animated, and hero photos change only with the dots. Booking scripts are shared by every theme and untouched.
 */
(function () {
    "use strict";
    var reduced = !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function startSlides() {
        var box = document.querySelector("[data-t7-slides]");
        if (!box) return;
        var frame = box.closest(".t7-window");
        var slides = Array.prototype.slice.call(box.querySelectorAll("img"));
        var dotBox = frame.querySelector("[data-t7-dots]");
        if (slides.length < 2 || !dotBox) return;
        var dots = Array.prototype.slice.call(dotBox.querySelectorAll("button"));
        var current = 0, wanted = 0, timer = 0, visible = !("IntersectionObserver" in window), resting = false;

        function load(i) {
            var img = slides[i];
            if (img.dataset.src) { img.src = img.dataset.src; delete img.dataset.src; }
            return img;
        }
        function schedule() {
            clearTimeout(timer);
            var play = !reduced && visible && !resting && !document.hidden;
            if (!play) return;
            load((current + 1) % slides.length);
            timer = setTimeout(function () { go((current + 1) % slides.length, 0); }, 5000);
        }
        // Waits for the photo, so the frame never fades to an empty picture; a photo that fails is skipped.
        function go(i, tries) {
            var img = load(i);
            wanted = i;
            clearTimeout(timer);
            function done() {
                if (wanted !== i) return;
                if (!img.naturalWidth) {
                    if (tries < slides.length) go((i + 1) % slides.length, tries + 1);
                    return;
                }
                slides[current].classList.remove("is-on");
                slides[current].setAttribute("aria-hidden", "true");
                dots[current].setAttribute("aria-current", "false");
                current = i;
                img.classList.add("is-on");
                img.removeAttribute("aria-hidden");
                dots[i].setAttribute("aria-current", "true");
                schedule();
            }
            if (img.complete) done();
            else {
                img.addEventListener("load", done, { once: true });
                img.addEventListener("error", done, { once: true });
            }
        }
        function rest(value) { return function () { resting = value; schedule(); }; }

        dotBox.hidden = false;
        dots.forEach(function (dot, i) { dot.addEventListener("click", function () { go(i, 0); }); });
        frame.addEventListener("mouseenter", rest(true));
        frame.addEventListener("mouseleave", rest(false));
        dotBox.addEventListener("focusin", function (e) { if (e.target.matches(":focus-visible")) rest(true)(); });
        dotBox.addEventListener("focusout", rest(false));
        document.addEventListener("visibilitychange", schedule);
        // Phones hide the window, so it never intersects there and no further photo is fetched.
        if ("IntersectionObserver" in window) new IntersectionObserver(function (entries) {
            visible = entries[entries.length - 1].isIntersecting;
            schedule();
        }).observe(frame);
        else schedule();
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startSlides);
    else startSlides();

    if (reduced) return;
    if (!("IntersectionObserver" in window)) return;

    function start() {
        var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                var el = entry.target;
                el.classList.add("t7-shown");
                requestAnimationFrame(function () { el.classList.remove("t7-wait"); });
                io.unobserve(el);
            });
        }, { rootMargin: "0px 0px -6% 0px", threshold: 0.08 });
        var fold = window.innerHeight;
        Array.prototype.forEach.call(document.querySelectorAll("[data-t7-reveal]"), function (el, i) {
            if (el.getBoundingClientRect().top < fold) return;
            el.classList.add("t7-wait");
            el.style.transitionDelay = (i % 4) * 0.08 + "s";
            io.observe(el);
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
