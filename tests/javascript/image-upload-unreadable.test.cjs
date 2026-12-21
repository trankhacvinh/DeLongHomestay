const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { File } = require('node:buffer');
const source = readFileSync(resolve(__dirname, '../../src/DeLong.Web/wwwroot/js/core/image-upload.js'), 'utf8');

function load() {
    const window = { location: { origin: 'https://thechillinghomestay.com' } };
    vm.runInNewContext(source, { window, document: {}, URL, File, FormData, setTimeout, clearTimeout });
    return window.DeLongImageUpload;
}

// What Android Chrome throws when the phone withdraws access to a picked photo.
function revokedFile() {
    const error = new Error('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.');
    error.name = 'NotReadableError';
    const file = new File([new Uint8Array(10)], 'cccd.jpg', { type: 'image/jpeg' });
    file.arrayBuffer = async () => { throw error; };
    file.slice = () => ({ arrayBuffer: async () => { throw error; } });
    return file;
}

test('keepReadable copies the photo into memory', async () => {
    const original = new File([new Uint8Array([1, 2, 3])], 'cccd.jpg', { type: 'image/jpeg', lastModified: 5 });
    const copy = await load().keepReadable(original);
    assert.notEqual(copy, original);
    assert.equal(copy.name, 'cccd.jpg');
    assert.equal(copy.type, 'image/jpeg');
    assert.deepEqual([...new Uint8Array(await copy.arrayBuffer())], [1, 2, 3]);
});

test('keepReadable turns a revoked photo into a Vietnamese message', async () => {
    await assert.rejects(load().keepReadable(revokedFile()), error => {
        assert.match(error.message, /Điện thoại không cho đọc ảnh/);
        assert.doesNotMatch(error.message, /requested file/);
        return true;
    });
});

test('prepareFile shows the Vietnamese message instead of NotReadableError', async () => {
    await assert.rejects(load().prepareFile('/api/public/booking-requests/prepare/identity-documents/front', revokedFile()), /Điện thoại không cho đọc ảnh/);
});
