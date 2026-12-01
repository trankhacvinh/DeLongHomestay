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

[Collection("PostgreSQL integration")]
public sealed class PublicStayExtensionTests
{
    [RoomLockPostgresFact]
    public async Task Web_guest_can_check_in_early_after_an_early_checkout_and_pays_the_fixed_fee()
    {
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(Environment.GetEnvironmentVariable("DELONG_TEST_CONNECTION")!).Options);
        await db.Database.MigrateAsync();
        var date = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(10));
        DateTime Utc(int hour, int minute = 0) => DateTime.SpecifyKind(date.ToDateTime(new TimeOnly(hour, minute)), DateTimeKind.Utc).AddHours(-7);
        var key = Guid.NewGuid().ToString("N");
        var property = new Property { Code = key, Name = "Synthetic", SiteSlug = key, PublicMinimumRemainingMinutes = 120 };
        var room = new Room { Property = property, Code = "R", Name = "Synthetic room", IsActive = true, IsPublished = true };
        var first = new RoomRate { Room = room, Name = "Khung 1", StartTime = new(12, 0), EndTime = new(15, 0), Price = 250000, IsActive = true, SortOrder = 1 };
        var second = new RoomRate { Room = room, Name = "Khung 2", StartTime = new(15, 30), EndTime = new(18, 30), Price = 250000, IsActive = true, SortOrder = 2 };
        var customer = new Customer { Property = property, Name = "Synthetic previous", Phone = "0900000000", NormalizedPhone = "0900000000" };
        // Previous guest leaves at 14:00 local, cleaning ends 14:30.
        var previous = new Booking { Property = property, Room = room, Customer = customer, Code = "SYN-" + key[..8], Status = BookingStatus.Confirmed,
            CheckInUtc = Utc(11), CheckOutUtc = Utc(14), RoomAmount = 250000 };
        db.AddRange(previous, first, second);
        await db.SaveChangesAsync();
        var root = Path.Combine(Path.GetTempPath(), "stay-extension-it-" + key);
        try
        {
            var paths = new StoragePaths(root, Path.Combine(root, "media"), "/uploads/rooms", true, true, false);
            var audit = new AuditService(db);
            var availability = new AvailabilityIntervalService(db, new PublicPropertyResolver(db), paths, new PricingService(db, audit));
            var calendar = (await availability.GetPublicAsync(key, room.Id, date, 1))!;
            Assert.Equal(50000m, calendar.StayExtensionPricePerHalfHour);
            var slot = calendar.Calendar[0].Slots.Single(x => x.RateId == second.Id);
            Assert.Equal(Utc(14, 30), slot.EarlyCheckInUtc);
            Assert.Null(calendar.Calendar[0].Slots.Single(x => x.RateId == first.Id).EarlyCheckInUtc);

            var service = new PublicBookingService(db, new BookingService(db, new CustomerService(db), audit), storagePaths: paths);
            PublicBookingRequest Request(DateTime checkIn, DateTime checkOut) => new()
            {
                RoomId = room.Id, RateId = second.Id, StayDate = date.ToString("yyyy-MM-dd"),
                CustomerName = "Synthetic early", CustomerPhone = "0901234567",
                RequestedCheckInUtc = checkIn, RequestedCheckOutUtc = checkOut
            };

            // Earlier than cleaning allows.
            Assert.Equal("stay_extension_unavailable", (await service.CreateRequestAsync(key, Request(Utc(14, 15), Utc(18, 30)))).Error?.Code);
            // Early checkout without early check-in.
            Assert.Equal("stay_extension_invalid", (await service.CreateRequestAsync(key, Request(Utc(15, 30), Utc(18)))).Error?.Code);

            var result = await service.CreateRequestAsync(key, Request(Utc(14, 30), Utc(18, 30)));
            Assert.Null(result.Error);
            var booking = await db.Bookings.AsNoTracking().Include(x => x.RateSegments)
                .SingleAsync(x => x.Id == result.Result!.BookingId);
            Assert.Equal(Utc(14, 30), booking.CheckInUtc);
            Assert.Equal(Utc(18, 30), booking.CheckOutUtc);
            Assert.Equal(250000m, booking.RoomAmount);
            Assert.Equal(100000m, booking.ExtraAmount);
            Assert.Equal(350000m, result.Result!.TotalAmount);
            Assert.Equal(100000m, result.Result.StayExtensionFee);
            Assert.Contains("Nhận sớm 1 tiếng", booking.Note);
            Assert.Equal(Utc(14, 30), Assert.Single(booking.RateSegments).CheckInUtc);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }
}
