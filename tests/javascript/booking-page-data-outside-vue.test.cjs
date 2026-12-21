const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

// Vue drops <script> tags inside the element it mounts. The CCCD upload script reads siteSlug from
// #public-booking-data after Vue starts, so the tag must sit outside #public-booking-page; otherwise
// CCCD photos on branch pages (/h/cn2, /h/cn3) were staged under the first branch and lost.
test('booking page data tag is outside the Vue root', () => {
    const page = readFileSync('src/DeLong.Web/Pages/Booking/Index.cshtml', 'utf8');
    const data = page.indexOf('<script id="public-booking-data"');
    const root = page.indexOf('<div id="public-booking-page"');
    assert.ok(data > 0 && root > 0);
    assert.ok(data < root, 'public-booking-data must come before the Vue root');
});

test('CCCD script falls back to the /h/{slug} branch in the URL', () => {
    const source = readFileSync('src/DeLong.Web/wwwroot/js/pages/public-booking-core-v2.js', 'utf8');
    assert.match(source, /pageData\.siteSlug \|\| decodeURIComponent\(\(window\.location\.pathname\.match\(/);
});
