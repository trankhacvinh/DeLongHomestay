using DeLong.Web.Common.Auditing;
using DeLong.Web.Common.Operations;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Cancellations;
using DeLong.Web.Features.Customers;
using DeLong.Web.Features.Operations;
using DeLong.Web.Features.Pricing;
using DeLong.Web.Features.PublicBooking;
using DeLong.Web.Features.Site;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace DeLong.Tests.Integration;

/// <summary>
/// Owner feedback 2026-12-04 (Miami): a stay 11:00–14:00 priced as Ca 1 (12:00–15:00) showed only its
/// name on the calendar. The admin calendar must carry the real stay times, and overlap rules must use
/// real check-in/out, never the shift. Times below are Asia/Ho_Chi_Minh.
/// </summary>
[Collection("PostgreSQL integration")]
public sealed class ActualStayCalendarTests
{
    private static AppDbContext Db() => new(new DbContextOptionsBuilder<AppDbContext>()
        .UseNpgsql(Environment.GetEnvironmentVariable("DELONG_TEST_CONNECTION")!).Options);
    private static BookingService Bookings(AppDbContext db) => new(db, new CustomerService(db), new AuditService(db));
    private static DateOnly Date => DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7)).AddDays(12);
    private static DateTimeOffset At(int hour, int minute = 0, int dayOffset = 0) =>
        new(Date.AddDays(dayOffset).ToDateTime(new TimeOnly(hour, minute)), TimeSpan.FromHours(7));

    private static async Task<(Property Property, Room Room, RoomRate Ca1)> SeedAsync(AppDbContext db)
    {
        await db.Database.MigrateAsync();
        var key = Guid.NewGuid().ToString("N");
        var property = new Property { Code = key, Name = "Actual stay test", PublicMinimumRemainingMinutes = 0, SiteSlug = key, IsActive = true, TimeZoneId = "Asia/Ho_Chi_Minh" };
        var room = new Room { Property = property, Code = key, Name = "Miami", IsActive = true, IsPublished = true };
        var ca1 = new RoomRate { Name = "Ca 1", StartTime = new(12, 0), EndTime = new(15, 0), Price = 270000, Type = RoomRateType.TimeSlot, IsActive = true, SortOrder = 1 };
        room.Rates.Add(ca1);
        room.Rates.Add(new RoomRate { Name = "Ca 2", StartTime = new(15, 30), EndTime = new(18, 30), Price = 270000, Type = RoomRateType.TimeSlot, IsActive = true, SortOrder = 2 });
        db.AddRange(property, room);
        await db.SaveChangesAsync();
        return (property, room, ca1);
    }

    private static CreateBookingRequest Order(Guid roomId, DateTimeOffset start, DateTimeOffset end, Guid? rateId = null, string phone = "0939650001") => new()
    {
        RoomId = roomId, RoomRateId = rateId, CustomerName = "Guest", CustomerPhone = phone,
        CheckIn = start, CheckOut = end, RoomAmount = 270000, Status = BookingStatus.Confirmed
    };

    private static UpdateBookingRequest Edit(BookingDto booking, DateTimeOffset start, DateTimeOffset end) => new()
    {
        RoomId = booking.RoomId, CustomerId = booking.CustomerId, CustomerName = "Guest", CustomerPhone = "0939650001",
        RoomRateId = booking.RoomRateId, CheckIn = start, CheckOut = end, RoomAmount = 270000
    };

    private static AvailabilityIntervalService Availability(AppDbContext db)
    {
        var root = Path.Combine(Path.GetTempPath(), "actual-stay-" + Guid.NewGuid());
        return new(db, new PublicPropertyResolver(db), new StoragePaths(root, Path.Combine(root, "media"), "/uploads/rooms", true, true, false), new PricingService(db, new AuditService(db)));
    }

    [RoomLockPostgresFact]
    public async Task TC02_ca1_booking_from_11_to_14_keeps_its_real_times_on_the_admin_calendar()
    {
        await using var db = Db();
        var (property, room, ca1) = await SeedAsync(db);
        var created = await Bookings(db).CreateAsync(property.Id, Order(room.Id, At(11), At(14), ca1.Id));
        Assert.Null(created.Error);
        // The booking time is stored as entered, not snapped to the shift.
        Assert.Equal(At(11).UtcDateTime, created.Booking!.CheckInUtc);
        Assert.Equal(At(14).UtcDateTime, created.Booking.CheckOutUtc);

        var admin = (await Availability(db).GetAdminAsync(property.Id, room.Id, Date, 1))!;
        var slot = admin.Calendar[0].Slots.Single(x => x.RateName == "Ca 1");
        var drawn = Assert.Single(slot.Occupied);
        Assert.Equal((At(12).UtcDateTime, At(14).UtcDateTime), (drawn.StartUtc, drawn.EndUtc));
        Assert.Equal((At(11).UtcDateTime, At(14).UtcDateTime), (drawn.BookingStartUtc, drawn.BookingEndUtc));
        var free = Assert.Single(slot.Free);
        Assert.Equal((At(14).UtcDateTime, At(15).UtcDateTime), (free.StartUtc, free.EndUtc));
        Assert.Empty(admin.Calendar[0].OutsideSlots!);
    }

    [RoomLockPostgresFact]
    public async Task TC04_TC05_long_stay_shows_real_times_in_every_shift_it_touches()
    {
        await using var db = Db();
        var (property, room, _) = await SeedAsync(db);
        Assert.Null((await Bookings(db).CreateAsync(property.Id, Order(room.Id, At(11), At(18)))).Error);
        var admin = (await Availability(db).GetAdminAsync(property.Id, room.Id, Date, 1))!;
        foreach (var slot in admin.Calendar[0].Slots)
        {
            var drawn = Assert.Single(slot.Occupied);
            Assert.Equal((At(11).UtcDateTime, At(18).UtcDateTime), (drawn.BookingStartUtc, drawn.BookingEndUtc));
        }
        Assert.Equal("occupied", admin.Calendar[0].Slots.Single(x => x.RateName == "Ca 1").State);
        var lastFree = Assert.Single(admin.Calendar[0].Slots.Single(x => x.RateName == "Ca 2").Free);
        Assert.Equal((At(18).UtcDateTime, At(18, 30).UtcDateTime), (lastFree.StartUtc, lastFree.EndUtc));
    }

    [RoomLockPostgresFact]
    public async Task Stay_between_two_shifts_is_returned_so_the_row_does_not_look_empty()
    {
        await using var db = Db();
        var (property, room, _) = await SeedAsync(db);
        var gap = await Bookings(db).CreateAsync(property.Id, Order(room.Id, At(15), At(15, 30)));
        Assert.Null(gap.Error);
        var day = (await Availability(db).GetAdminAsync(property.Id, room.Id, Date, 1))!.Calendar[0];
        Assert.All(day.Slots, slot => Assert.Empty(slot.Occupied));
        var outside = Assert.Single(day.OutsideSlots!);
        Assert.Equal(gap.Booking!.Id, outside.BookingId);
        Assert.Equal((At(15).UtcDateTime, At(15, 30).UtcDateTime), (outside.BookingStartUtc, outside.BookingEndUtc));
    }

    [RoomLockPostgresFact]
    public async Task TC06_stay_over_midnight_is_on_both_dates()
    {
        await using var db = Db();
        var (property, room, _) = await SeedAsync(db);
        Assert.Null((await Bookings(db).CreateAsync(property.Id, Order(room.Id, At(22), At(2, 0, 1)))).Error);
        var admin = (await Availability(db).GetAdminAsync(property.Id, room.Id, Date, 2))!;
        Assert.Single(admin.Calendar[0].OutsideSlots!);
        var next = Assert.Single(admin.Calendar[1].OutsideSlots!);
        Assert.Equal((At(22).UtcDateTime, At(2, 0, 1).UtcDateTime), (next.BookingStartUtc, next.BookingEndUtc));
    }

    [RoomLockPostgresFact]
    public async Task TC07_TC08_TC09_overlap_uses_real_times_and_allows_touching_stays()
    {
        await using var db = Db();
        var (property, room, ca1) = await SeedAsync(db);
        var service = Bookings(db);
        Assert.Null((await service.CreateAsync(property.Id, Order(room.Id, At(11), At(14), ca1.Id))).Error);
        // TC07: partial overlap, even though the new one is "Ca 1" too and the shift code is the same.
        Assert.Equal("booking_conflict", (await service.CreateAsync(property.Id, Order(room.Id, At(13), At(15), ca1.Id, "0939650002"))).Error?.Code);
        // Partial overlap at the start, outside the shift's 12:00 start.
        Assert.Equal("booking_conflict", (await service.CreateAsync(property.Id, Order(room.Id, At(10), At(11, 30), null, "0939650002"))).Error?.Code);
        // TC08: exact same time.
        Assert.Equal("booking_conflict", (await service.CreateAsync(property.Id, Order(room.Id, At(11), At(14), ca1.Id, "0939650002"))).Error?.Code);
        // TC09: the next guest may start exactly when the previous one leaves (no buffer on staff bookings).
        Assert.Null((await service.CreateAsync(property.Id, Order(room.Id, At(14), At(15), ca1.Id, "0939650003"))).Error);
        Assert.Equal(2, await db.Bookings.CountAsync(x => x.RoomId == room.Id));
    }

    [RoomLockPostgresFact]
    public async Task TC10_TC13_extending_is_checked_and_editing_never_conflicts_with_itself()
    {
        await using var db = Db();
        var (property, room, ca1) = await SeedAsync(db);
        var service = Bookings(db);
        var first = (await service.CreateAsync(property.Id, Order(room.Id, At(11), At(14), ca1.Id))).Booking!;
        Assert.Null((await service.CreateAsync(property.Id, Order(room.Id, At(16), At(18), null, "0939650002"))).Error);
        // TC13: saving the same times (or shrinking) does not clash with itself.
        Assert.Null((await service.UpdateAsync(property.Id, first.Id, Edit(first, At(11), At(14)))).Error);
        Assert.Null((await service.UpdateAsync(property.Id, first.Id, Edit(first, At(11, 30), At(14)))).Error);
        // TC10: extending into the next stay is rejected; extending up to it is allowed and shows on the calendar.
        Assert.Equal("booking_conflict", (await service.UpdateAsync(property.Id, first.Id, Edit(first, At(11), At(16, 30)))).Error?.Code);
        Assert.Null((await service.UpdateAsync(property.Id, first.Id, Edit(first, At(11), At(16)))).Error);
        var ca1Slot = (await Availability(db).GetAdminAsync(property.Id, room.Id, Date, 1))!.Calendar[0].Slots.Single(x => x.RateName == "Ca 1");
        Assert.Equal(At(16).UtcDateTime, Assert.Single(ca1Slot.Occupied).BookingEndUtc);
        Assert.Empty(ca1Slot.Free);
    }

    [RoomLockPostgresFact]
    public async Task TC11_cancelling_frees_the_time()
    {
        await using var db = Db();
        var (property, room, ca1) = await SeedAsync(db);
        var service = Bookings(db);
        var booking = (await service.CreateAsync(property.Id, Order(room.Id, At(11), At(14), ca1.Id))).Booking!;
        Assert.Null((await service.ChangeStatusAsync(property.Id, booking.Id, BookingStatus.Cancelled, cancel: new CancelDetails("Khách đổi ý"))).Error);
        var slot = (await Availability(db).GetAdminAsync(property.Id, room.Id, Date, 1))!.Calendar[0].Slots.Single(x => x.RateName == "Ca 1");
        Assert.Equal("available", slot.State);
        Assert.Empty(slot.Occupied);
        Assert.Null((await service.CreateAsync(property.Id, Order(room.Id, At(11), At(14), ca1.Id, "0939650002"))).Error);
    }

    [RoomLockPostgresFact]
    public async Task TC12_two_staff_saving_the_same_room_at_once_create_only_one_booking()
    {
        Guid propertyId, roomId;
        await using (var seedDb = Db())
        {
            var (property, room, _) = await SeedAsync(seedDb);
            propertyId = property.Id; roomId = room.Id;
        }
        async Task<BookingOperationError?> SaveAsync(string phone, DateTimeOffset start, DateTimeOffset end)
        {
            await using var db = Db();
            return (await Bookings(db).CreateAsync(propertyId, Order(roomId, start, end, null, phone))).Error;
        }
        var results = await Task.WhenAll(
            SaveAsync("0939650011", At(11), At(14)),
            SaveAsync("0939650012", At(12), At(15)));
        Assert.Single(results, error => error is null);
        Assert.Single(results, error => error?.Code == "booking_conflict");
        await using var check = Db();
        Assert.Equal(1, await check.Bookings.CountAsync(x => x.RoomId == roomId));
    }
}
