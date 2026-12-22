using DeLong.Web.Common.Auditing;
using DeLong.Web.Common.Operations;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Customers;
using DeLong.Web.Features.Operations;
using DeLong.Web.Features.Pricing;
using DeLong.Web.Features.PublicBooking;
using DeLong.Web.Features.Site;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace DeLong.Tests.Integration;

/// <summary>
/// Yesterday's row stays on the public calendar until the branch's rollover time: last night's
/// overnight slot can still be booked, yesterday's finished slots cannot.
/// </summary>
[Collection("PostgreSQL integration")]
public sealed class PublicCalendarDayRolloverTests
{
    // A fixed-offset zone where it is about 03:00 right now, so the test does not depend on the clock.
    private static TimeZoneInfo ZoneAtThreeAm()
    {
        var offset = 3 - DateTime.UtcNow.Hour;
        if (offset < -12) offset += 24;
        if (offset > 14) offset -= 24;
        var id = offset == 0 ? "Etc/UTC" : offset > 0 ? $"Etc/GMT-{offset}" : $"Etc/GMT+{-offset}";
        return TimeZoneInfo.FindSystemTimeZoneById(id);
    }

    [RemainingWindowPostgresTheory]
    [InlineData(360, true)]   // hide yesterday at 06:00: still visible at 03:00
    [InlineData(0, false)]    // hide at midnight (old behaviour)
    public async Task Last_nights_overnight_slot_stays_bookable_until_rollover(int rolloverMinutes, bool carried)
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(Environment.GetEnvironmentVariable("DELONG_TEST_CONNECTION")!).Options);
        await db.Database.MigrateAsync();
        var zone = ZoneAtThreeAm();
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, zone));
        var yesterday = today.AddDays(-1);
        var key = Guid.NewGuid().ToString("N");
        var property = new Property { Code = key, Name = "Synthetic", SiteSlug = key, TimeZoneId = zone.Id, PublicCalendarDayRolloverMinutes = rolloverMinutes };
        var room = new Room { Property = property, Code = "R", Name = "Synthetic room", IsActive = true, IsPublished = true };
        var evening = new RoomRate { Room = room, Name = "Ca 3", StartTime = new(18, 0), EndTime = new(21, 0), Price = 210000, IsActive = true, SortOrder = 1 };
        var overnight = new RoomRate { Room = room, Name = "Qua đêm", Type = RoomRateType.Overnight, IsOvernight = true, StartTime = new(21, 0), EndTime = new(9, 30), Price = 350000, IsActive = true, SortOrder = 2 };
        db.AddRange(evening, overnight); await db.SaveChangesAsync();
        var root = Path.Combine(Path.GetTempPath(), "rollover-test-" + key);
        try
        {
            var bookingService = new BookingService(db, new CustomerService(db), new AuditService(db));
            var service = new PublicBookingService(db, bookingService);
            var availability = new AvailabilityIntervalService(db, new PublicPropertyResolver(db),
                new StoragePaths(root, Path.Combine(root, "media"), "/uploads/rooms", true, true, false), new PricingService(db, new AuditService(db)));

            var calendar = (await availability.GetPublicAsync(key, room.Id, yesterday, 2))!;
            var night = calendar.Calendar[0].Slots.Single(x => x.RateId == overnight.Id);
            var ended = calendar.Calendar[0].Slots.Single(x => x.RateId == evening.Id);
            Assert.Equal("ended", ended.State);
            Assert.Null(ended.BookableStartUtc);
            Assert.Equal(carried, night.BookableStartUtc.HasValue);
            // Today's row is unaffected.
            Assert.NotNull(calendar.Calendar[1].Slots.Single(x => x.RateId == overnight.Id).BookableStartUtc);

            var stayDate = yesterday.ToString("yyyy-MM-dd");
            var result = await service.CreateRequestAsync(key, new PublicBookingRequest { RoomId = room.Id, RateId = overnight.Id, StayDate = stayDate,
                CustomerName = "Synthetic night", CustomerPhone = "0901234567", Slots = [new(stayDate, overnight.Id)] });
            if (carried)
            {
                Assert.Null(result.Error);
                var booking = await db.Bookings.AsNoTracking().SingleAsync(x => x.Id == result.Result!.BookingId);
                Assert.Equal(BookingStatus.Held, booking.Status);
            }
            else Assert.Equal("validation", result.Error?.Code);

            var late = await service.CreateRequestAsync(key, new PublicBookingRequest { RoomId = room.Id, RateId = evening.Id, StayDate = stayDate,
                CustomerName = "Synthetic late", CustomerPhone = "0907654321", Slots = [new(stayDate, evening.Id)] });
            Assert.Equal(carried ? "slot_ended" : "validation", late.Error?.Code);
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, true); }
    }
}
