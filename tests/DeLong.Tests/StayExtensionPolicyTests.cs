using DeLong.Web.Common.Operations;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Operations;
using DeLong.Web.Features.PublicBooking;
using Xunit;

namespace DeLong.Tests;

public sealed class StayExtensionPolicyTests
{
    // Times are written as UTC "local-like" hours to keep the examples readable:
    // slots 12:00–15:00, 15:30–18:30, 19:00–22:00, 30 min cleaning, online threshold 120 min.
    private static DateTime At(int hour, int minute = 0) => new(2026, 12, 15, hour, minute, 0, DateTimeKind.Utc);
    private static readonly AvailabilityRangeDto Slot1 = new(At(12), At(15));
    private static readonly AvailabilityRangeDto Slot2 = new(At(15, 30), At(18, 30));
    private static readonly AvailabilityRangeDto Slot3 = new(At(19), At(22));
    private static readonly DateTime LongAgo = At(0);

    // Booking times already widened by the 30 min cleaning buffer, as the availability service does.
    private static AvailabilityOccupancyInput Guest(DateTime checkIn, DateTime checkOut) =>
        new(Guid.NewGuid(), BookingStatus.Confirmed, checkIn.AddMinutes(-30), checkOut.AddMinutes(30));

    [Fact]
    public void Previous_guest_leaving_early_lets_the_next_slot_check_in_after_cleaning()
    {
        var occupancy = new[] { Guest(At(11), At(14)) };
        Assert.Equal(At(14, 30), StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, occupancy, 120, LongAgo));
    }

    [Fact]
    public void No_early_check_in_when_the_previous_slot_can_still_be_sold_online()
    {
        // The previous guest leaves at 12:00, so 12:30–15:00 (150 min) can still be sold as a shortened slot.
        var occupancy = new[] { Guest(At(9), At(12)) };
        Assert.Null(StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, occupancy, 120, LongAgo));
        // Nobody in the previous slot at all.
        Assert.Null(StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, [], 120, LongAgo));
    }

    [Fact]
    public void A_previous_slot_locked_by_overlap_offers_its_free_part_as_early_check_in()
    {
        // Same stay as above, but the branch locks whole slots that a booking runs into, so 12:30–15:00
        // is no longer sold online and the next slot's guest may check in early instead.
        var occupancy = new[] { Guest(At(9), At(12)) };
        Assert.Equal(At(12, 30), StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, occupancy, 120, LongAgo,
            new SlotOverlapLockSettings(true, 0)));
    }

    [Fact]
    public void No_early_check_in_when_cleaning_ends_less_than_30_minutes_before_the_slot()
    {
        var occupancy = new[] { Guest(At(12), At(14, 40)) };
        Assert.Null(StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, occupancy, 120, LongAgo));
    }

    [Fact]
    public void Early_check_in_is_rounded_up_and_never_in_the_past()
    {
        var occupancy = new[] { Guest(At(12), At(13, 50)) };
        Assert.Equal(At(14, 30), StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, occupancy, 120, LongAgo));
        Assert.Equal(At(14, 45), StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, occupancy, 120, At(14, 32)));
        Assert.Null(StayExtensionPolicy.EarliestCheckIn(Slot2.StartUtc, Slot1, occupancy, 120, At(15, 10)));
    }

    [Fact]
    public void Next_guest_arriving_late_allows_a_late_checkout_until_cleaning_starts()
    {
        var occupancy = new[] { Guest(At(17), At(18, 30)) };
        Assert.Equal(At(16, 30), StayExtensionPolicy.LatestCheckOut(Slot1.EndUtc, Slot2, occupancy, 120));
        Assert.Null(StayExtensionPolicy.LatestCheckOut(Slot1.EndUtc, Slot2, [], 120));
        Assert.Null(StayExtensionPolicy.LatestCheckOut(Slot3.EndUtc, null, occupancy, 120));
    }

    [Fact]
    public void No_late_checkout_when_the_next_slot_is_fully_booked_from_its_start()
    {
        var occupancy = new[] { Guest(At(15, 30), At(18, 30)) };
        Assert.Null(StayExtensionPolicy.LatestCheckOut(Slot1.EndUtc, Slot2, occupancy, 120));
    }

    [Theory]
    [InlineData(14, 30, 18, 30, 100000)]
    [InlineData(14, 30, 18, 0, 50000)]
    [InlineData(14, 30, 17, 30, 0)]
    [InlineData(15, 15, 18, 30, 50000)]
    public void Fee_counts_each_started_half_hour_beyond_the_slot_length(int inHour, int inMinute, int outHour, int outMinute, int expected)
    {
        Assert.Equal(expected, StayExtensionPolicy.Fee(At(inHour, inMinute), At(outHour, outMinute), TimeSpan.FromHours(3), 50000m));
    }

    [Fact]
    public void Settings_default_to_on_and_respect_room_overrides()
    {
        var off = Guid.NewGuid();
        var custom = Guid.NewGuid();
        var settings = StayExtensionSettings.Defaults with
        {
            Rooms = [new(off, StayExtensionSettings.ModeOff, null), new(custom, StayExtensionSettings.ModeCustom, 70000m)]
        };
        Assert.Equal(50000m, settings.PriceFor(Guid.NewGuid()));
        Assert.Null(settings.PriceFor(off));
        Assert.Equal(70000m, settings.PriceFor(custom));
        Assert.Null((settings with { EarlyCheckInEnabled = false, LateCheckOutEnabled = false }).PriceFor(custom));
    }

    [Fact]
    public async Task Settings_store_round_trips_and_rejects_bad_prices()
    {
        var root = Path.Combine(Path.GetTempPath(), "stay-extension-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new StayExtensionSettingsStore(new StoragePaths(root, Path.Combine(root, "media"), "/uploads/rooms", true, true, false));
            var propertyId = Guid.NewGuid();
            var roomId = Guid.NewGuid();
            Assert.Equal(StayExtensionSettings.Defaults.PricePerHalfHour, (await store.GetAsync(propertyId)).PricePerHalfHour);
            var (_, error) = await store.SaveAsync(propertyId, new UpdateStayExtensionSettingsRequest { PricePerHalfHour = -1 });
            Assert.NotNull(error);
            var (saved, saveError) = await store.SaveAsync(propertyId, new UpdateStayExtensionSettingsRequest
            {
                EarlyCheckInEnabled = true,
                LateCheckOutEnabled = false,
                PricePerHalfHour = 60000,
                Rooms = [new(roomId, StayExtensionSettings.ModeCustom, 80000m)]
            });
            Assert.Null(saveError);
            var loaded = await store.GetAsync(propertyId);
            Assert.False(loaded.LateCheckOutEnabled);
            Assert.Equal(60000m, loaded.PricePerHalfHour);
            Assert.Equal(80000m, loaded.PriceFor(roomId));
            Assert.Equal(saved!.PricePerHalfHour, loaded.PricePerHalfHour);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
