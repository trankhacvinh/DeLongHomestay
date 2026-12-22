using DeLong.Web.Features.PublicBooking;
using Xunit;

namespace DeLong.Tests;

public sealed class PublicCalendarDayTests
{
    private static readonly TimeZoneInfo Vietnam = TimeZoneInfo.FindSystemTimeZoneById("Asia/Ho_Chi_Minh");

    // 2026-12-23 local time = UTC + 7.
    private static DateTime LocalToUtc(int day, int hour, int minute = 0) =>
        new DateTime(2026, 12, day, hour, minute, 0, DateTimeKind.Utc).AddHours(-7);

    [Theory]
    [InlineData(0, 30, 120, 22)]   // 00:30 with default 02:00 rollover: yesterday still shown
    [InlineData(1, 59, 120, 22)]
    [InlineData(2, 0, 120, 23)]    // at 02:00 the calendar starts today
    [InlineData(0, 30, 0, 23)]     // 00:00 = old behaviour
    [InlineData(5, 0, 360, 22)]    // owner can pick a later time, e.g. 06:00
    public void Today_moves_at_the_rollover_time(int hour, int minute, int rollover, int expectedDay)
    {
        var today = PublicCalendarDay.Today(Vietnam, rollover, LocalToUtc(23, hour, minute));
        Assert.Equal(new DateOnly(2026, 12, expectedDay), today);
    }

    [Fact]
    public void Carried_over_day_only_sells_slots_that_have_not_ended()
    {
        var now = LocalToUtc(23, 1, 0);
        var yesterday = new DateOnly(2026, 12, 22);
        var publicToday = PublicCalendarDay.Today(Vietnam, 120, now);
        var realToday = new DateOnly(2026, 12, 23);

        // Last night's 21:00–09:30 overnight slot is still running: bookable.
        Assert.False(PublicCalendarDay.IsClosed(yesterday, LocalToUtc(23, 9, 30), publicToday, realToday, now));
        // Yesterday's 18:00–21:00 slot is over.
        Assert.True(PublicCalendarDay.IsClosed(yesterday, LocalToUtc(22, 21, 0), publicToday, realToday, now));
        // Today's slots are untouched.
        Assert.False(PublicCalendarDay.IsClosed(realToday, LocalToUtc(23, 14, 0), publicToday, realToday, now));
    }

    [Fact]
    public void After_rollover_yesterday_is_closed_even_if_its_overnight_slot_still_runs()
    {
        var now = LocalToUtc(23, 3, 0);
        var publicToday = PublicCalendarDay.Today(Vietnam, 120, now);
        Assert.True(PublicCalendarDay.IsClosed(new DateOnly(2026, 12, 22), LocalToUtc(23, 9, 30), publicToday, new DateOnly(2026, 12, 23), now));
    }
}
