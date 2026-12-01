// Early check-in / late checkout options for the public booking calendar.
// The server decides when early or late times are possible (slot.earlyCheckInUtc / slot.lateCheckOutUtc)
// and re-checks the chosen times and the fee on submit; this file only builds the choices to show.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.DeLongStayExtension = api;
})(typeof self !== 'undefined' ? self : this, function () {
    const minute = 60 * 1000;
    const blockMinutes = 30;

    const ms = value => new Date(value).getTime();
    const iso = time => new Date(time).toISOString().replace('.000Z', 'Z');

    function fee(checkIn, checkOut, nominalMs, pricePerHalfHour) {
        const extra = ms(checkOut) - ms(checkIn) - nominalMs;
        if (!(extra > 0) || !(pricePerHalfHour > 0)) return 0;
        return Math.ceil(extra / (blockMinutes * minute) - 1e-9) * pricePerHalfHour;
    }

    function duration(totalMs) {
        const minutes = Math.round(totalMs / minute);
        const hours = Math.floor(minutes / 60);
        const rest = minutes % 60;
        if (!hours) return `${rest} phút`;
        return rest ? `${hours} tiếng ${rest}` : `${hours} tiếng`;
    }

    /**
     * Options for one selection. `first`/`last` are the first and last selected slots.
     * Returns [] when neither early check-in nor late checkout is possible.
     */
    function options(first, last, pricePerHalfHour) {
        if (!first || !last || pricePerHalfHour === null || pricePerHalfHour === undefined) return [];
        const price = Number(pricePerHalfHour);
        if (!Number.isFinite(price) || price < 0) return [];
        const nominalIn = ms(first.startUtc);
        const nominalOut = ms(last.endUtc);
        const nominal = nominalOut - nominalIn;
        if (!(nominal > 0)) return [];
        if ((first.bookableStartUtc && ms(first.bookableStartUtc) !== nominalIn) ||
            (last.bookableEndUtc && ms(last.bookableEndUtc) !== nominalOut)) return [];
        const make = (id, title, checkIn, checkOuts) => {
            const outs = checkOuts.map(out => ({
                checkInUtc: iso(checkIn),
                checkOutUtc: iso(out),
                fee: fee(checkIn, out, nominal, price),
                duration: duration(out - checkIn)
            }));
            return outs.length ? { id, title, outs } : null;
        };
        const result = [make('slot', 'Đúng khung giờ', nominalIn, [nominalOut])];
        const early = first.earlyCheckInUtc ? ms(first.earlyCheckInUtc) : NaN;
        if (Number.isFinite(early) && early < nominalIn) {
            result.push(make('early', 'Nhận sớm, trả đúng giờ', early, [nominalOut]));
            const earlyOuts = [];
            for (let out = early + nominal; out < nominalOut; out += blockMinutes * minute) earlyOuts.push(out);
            result.push(make('earlyOut', 'Nhận sớm, trả sớm', early, earlyOuts));
        }
        const late = last.lateCheckOutUtc ? ms(last.lateCheckOutUtc) : NaN;
        if (Number.isFinite(late) && late > nominalOut) {
            const lateOuts = [];
            for (let out = nominalOut + blockMinutes * minute; out < late; out += blockMinutes * minute) lateOuts.push(out);
            lateOuts.push(late);
            result.push(make('late', 'Trả phòng muộn', nominalIn, lateOuts));
        }
        const list = result.filter(Boolean);
        return list.length > 1 ? list : [];
    }

    return { options, fee, duration };
});
