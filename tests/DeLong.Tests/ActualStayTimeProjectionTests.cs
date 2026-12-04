using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Operations;
using Xunit;

namespace DeLong.Tests;

/// <summary>
/// Lịch phòng V2: a stay is drawn per shift column, but its real check-in/out must survive the clipping
/// so the bar can say "11:00–14:00" and the free time is computed from the real stay.
/// Times are Asia/Ho_Chi_Minh (UTC+7): Ca 1 12:00–15:00 local = 05:00–08:00 UTC.
/// </summary>
public sealed class ActualStayTimeProjectionTests
{
    private static readonly DateTime Day = new(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
    private static DateTime Local(int hour, int minute = 0, int dayOffset = 0) =>
        Day.AddDays(dayOffset).AddHours(hour - 7).AddMinutes(minute);

    private static readonly DateTime Ca1Start = Local(12);
    private static readonly DateTime Ca1End = Local(15);
    private static readonly DateTime Ca2Start = Local(15, 30);
    private static readonly DateTime Ca2End = Local(18, 30);

    private static AvailabilityOccupancyInput Stay(DateTime start, DateTime end, Guid? id = null) =>
        new(id ?? Guid.NewGuid(), BookingStatus.Confirmed, start, end, BookingStartUtc: start, BookingEndUtc: end);

    [Fact]
    public void TC01_full_shift_booking_fills_the_shift_and_keeps_its_times()
    {
        var result = AvailabilityIntervalProjector.Project(Ca1Start, Ca1End, [Stay(Ca1Start, Ca1End)]);
        Assert.Equal("occupied", result.State);
        Assert.Empty(result.Free);
        var drawn = Assert.Single(result.Occupied);
        Assert.Equal((Ca1Start, Ca1End), (drawn.ActualStartUtc, drawn.ActualEndUtc));
    }

    [Fact]
    public void TC02_stay_11_to_14_keeps_11_00_and_leaves_only_14_to_15_free()
    {
        var result = AvailabilityIntervalProjector.Project(Ca1Start, Ca1End, [Stay(Local(11), Local(14))]);
        var drawn = Assert.Single(result.Occupied);
        // Drawn part is clipped to the column ...
        Assert.Equal((Ca1Start, Local(14)), (drawn.StartUtc, drawn.EndUtc));
        // ... but the real stay is kept for the label and tooltip.
        Assert.Equal((Local(11), Local(14)), (drawn.ActualStartUtc, drawn.ActualEndUtc));
        var free = Assert.Single(result.Free);
        Assert.Equal((Local(14), Ca1End), (free.StartUtc, free.EndUtc));
        Assert.Equal("partial", result.State);
    }

    [Fact]
    public void TC03_stay_13_to_16_reaches_into_the_next_shift_with_its_real_end()
    {
        var stay = Stay(Local(13), Local(16));
        var ca1 = AvailabilityIntervalProjector.Project(Ca1Start, Ca1End, [stay]);
        var ca2 = AvailabilityIntervalProjector.Project(Ca2Start, Ca2End, [stay]);
        Assert.Equal(Local(16), Assert.Single(ca1.Occupied).ActualEndUtc);
        Assert.Equal((Ca1Start, Local(13)), (Assert.Single(ca1.Free).StartUtc, Assert.Single(ca1.Free).EndUtc));
        var second = Assert.Single(ca2.Occupied);
        Assert.Equal((Ca2Start, Local(16)), (second.StartUtc, second.EndUtc));
        Assert.Equal((Local(13), Local(16)), (second.ActualStartUtc, second.ActualEndUtc));
        Assert.Equal((Local(16), Ca2End), (Assert.Single(ca2.Free).StartUtc, Assert.Single(ca2.Free).EndUtc));
    }

    [Fact]
    public void TC04_stay_11_to_16_fills_ca1_and_keeps_both_outside_edges()
    {
        var result = AvailabilityIntervalProjector.Project(Ca1Start, Ca1End, [Stay(Local(11), Local(16))]);
        Assert.Equal("occupied", result.State);
        Assert.Empty(result.Free);
        var drawn = Assert.Single(result.Occupied);
        Assert.Equal((Local(11), Local(16)), (drawn.ActualStartUtc, drawn.ActualEndUtc));
    }

    [Fact]
    public void TC05_stay_across_several_shifts_is_in_every_shift_with_the_same_real_times()
    {
        var id = Guid.NewGuid();
        var stay = Stay(Local(12), Local(18, 30), id);
        foreach (var (start, end) in new[] { (Ca1Start, Ca1End), (Ca2Start, Ca2End) })
        {
            var result = AvailabilityIntervalProjector.Project(start, end, [stay]);
            var drawn = Assert.Single(result.Occupied);
            Assert.Equal(id, drawn.BookingId);
            Assert.Equal((Local(12), Local(18, 30)), (drawn.ActualStartUtc, drawn.ActualEndUtc));
            Assert.Equal("occupied", result.State);
        }
    }

    [Fact]
    public void Turnover_padding_is_not_shown_as_the_stay_time()
    {
        // The public calendar pads stays by 30 minutes for cleaning; the real stay must stay 11:00–14:00.
        var padded = new AvailabilityOccupancyInput(Guid.NewGuid(), BookingStatus.Confirmed, Local(10, 30), Local(14, 30),
            BookingStartUtc: Local(11), BookingEndUtc: Local(14));
        var result = AvailabilityIntervalProjector.Project(Ca1Start, Ca1End, [padded]);
        Assert.Equal((Local(14, 30), Ca1End), (Assert.Single(result.Free).StartUtc, Assert.Single(result.Free).EndUtc));
        Assert.Equal((Local(11), Local(14)), (Assert.Single(result.Occupied).ActualStartUtc, Assert.Single(result.Occupied).ActualEndUtc));
    }

    [Fact]
    public void Old_callers_without_actual_times_fall_back_to_the_interval()
    {
        var plain = new AvailabilityOccupancyInput(Guid.NewGuid(), BookingStatus.Confirmed, Local(11), Local(14));
        var drawn = Assert.Single(AvailabilityIntervalProjector.Project(Ca1Start, Ca1End, [plain]).Occupied);
        Assert.Equal((Local(11), Local(14)), (drawn.ActualStartUtc, drawn.ActualEndUtc));
    }

    [Fact]
    public void A_stay_between_two_shifts_is_listed_as_outside_the_shifts()
    {
        var shifts = new[] { new AvailabilityRangeDto(Ca1Start, Ca1End), new AvailabilityRangeDto(Ca2Start, Ca2End) };
        var between = Stay(Local(15), Local(15, 30));
        var morning = Stay(Local(8), Local(11));
        var inShift = Stay(Local(11), Local(14));
        var outside = AvailabilityIntervalService.OutsideSlotRanges(Local(0), Local(0, 0, 1), shifts, [inShift, between, morning]);
        Assert.Equal(new[] { morning.BookingId, between.BookingId }, outside.Select(x => x.BookingId).ToArray());
    }

    [Fact]
    public void TC06_stay_over_midnight_is_listed_on_both_dates_when_no_shift_covers_it()
    {
        var shifts = new[] { new AvailabilityRangeDto(Ca1Start, Ca1End) };
        var nextShifts = new[] { new AvailabilityRangeDto(Local(12, 0, 1), Local(15, 0, 1)) };
        var overnight = Stay(Local(23), Local(1, 0, 1));
        Assert.Single(AvailabilityIntervalService.OutsideSlotRanges(Local(0), Local(0, 0, 1), shifts, [overnight]));
        var nextDay = Assert.Single(AvailabilityIntervalService.OutsideSlotRanges(Local(0, 0, 1), Local(0, 0, 2), nextShifts, [overnight]));
        Assert.Equal((Local(23), Local(1, 0, 1)), (nextDay.ActualStartUtc, nextDay.ActualEndUtc));
        // A stay that ends exactly at midnight does not leak into the next date.
        var toMidnight = Stay(Local(20), Local(0, 0, 1));
        Assert.Empty(AvailabilityIntervalService.OutsideSlotRanges(Local(0, 0, 1), Local(0, 0, 2), nextShifts, [toMidnight]));
    }
}
