using DeLong.Web.Features.Operations;
using DeLong.Web.Features.PublicBooking;
using Xunit;

namespace DeLong.Tests;

public sealed class PublicRemainingTimePolicyTests
{
    [Theory]
    [InlineData(119, true)]
    [InlineData(120, true)]
    [InlineData(121, false)]
    public void Partial_window_obeys_inclusive_threshold(int remaining, bool blocked)
    {
        var start = new DateTime(2031, 1, 1, 14, 0, 0, DateTimeKind.Utc);
        var end = start.AddHours(3);
        Assert.Equal(blocked, PublicRemainingTimePolicy.IsTooShort(start, end, new(end.AddMinutes(-remaining), end), 120));
    }

    [Fact]
    public void Whole_short_slot_and_disabled_threshold_remain_bookable()
    {
        var start = DateTime.UtcNow;
        var end = start.AddHours(2);
        Assert.False(PublicRemainingTimePolicy.IsTooShort(start, end, new(start, end), 120));
        Assert.False(PublicRemainingTimePolicy.IsTooShort(start, end, new(start.AddMinutes(30), end), 0));
    }

    [Fact]
    public void Overnight_slot_uses_elapsed_time_across_dates()
    {
        var start = new DateTime(2031, 1, 1, 21, 0, 0, DateTimeKind.Utc);
        var end = start.AddHours(12);
        Assert.True(PublicRemainingTimePolicy.IsTooShort(start, end, new(end.AddHours(-2), end), 120));
        Assert.False(PublicRemainingTimePolicy.IsTooShort(start, end, new(start, end.AddMinutes(-30)), 120));
    }

    // Slot 14:30–17:30; the guest before stays to 14:40, cleaning makes the slot free from 15:10.
    [Fact]
    public void Lock_whole_slot_blocks_any_intrusion_even_with_a_long_rest()
    {
        var start = new DateTime(2031, 1, 1, 7, 30, 0, DateTimeKind.Utc);
        var end = start.AddHours(3);
        var free = new AvailabilityRangeDto(start.AddMinutes(40), end);
        Assert.False(PublicRemainingTimePolicy.IsTooShort(start, end, free, 120));
        Assert.True(PublicRemainingTimePolicy.IsTooShort(start, end, free, 120, new SlotOverlapLockSettings(true, 0)));
        Assert.True(PublicRemainingTimePolicy.IsLockedByOverlap(start, end, free, new SlotOverlapLockSettings(true, 0)));
        Assert.False(PublicRemainingTimePolicy.IsLockedByOverlap(start, end, free, new SlotOverlapLockSettings(false, 0)));
        Assert.False(PublicRemainingTimePolicy.IsLockedByOverlap(start, end, free, null));
    }

    [Theory]
    [InlineData(15, 15, false)]
    [InlineData(16, 15, true)]
    [InlineData(1, 0, true)]
    public void Lock_whole_slot_ignores_intrusions_within_tolerance(int lostMinutes, int tolerance, bool locked)
    {
        var start = new DateTime(2031, 1, 1, 7, 30, 0, DateTimeKind.Utc);
        var end = start.AddHours(3);
        var settings = new SlotOverlapLockSettings(true, tolerance);
        Assert.Equal(locked, PublicRemainingTimePolicy.IsLockedByOverlap(start, end, new(start.AddMinutes(lostMinutes), end), settings));
        Assert.Equal(locked, PublicRemainingTimePolicy.IsLockedByOverlap(start, end, new(start, end.AddMinutes(-lostMinutes)), settings));
    }

    [Fact]
    public void Lock_whole_slot_never_blocks_an_untouched_slot()
    {
        var start = new DateTime(2031, 1, 1, 7, 30, 0, DateTimeKind.Utc);
        var end = start.AddHours(3);
        Assert.False(PublicRemainingTimePolicy.IsTooShort(start, end, new(start, end), 120, new SlotOverlapLockSettings(true, 0)));
    }
}
