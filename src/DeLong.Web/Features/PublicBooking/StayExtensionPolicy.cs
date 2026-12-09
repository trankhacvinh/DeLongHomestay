using DeLong.Web.Features.Operations;

namespace DeLong.Web.Features.PublicBooking;

/// <summary>
/// Early check-in and late checkout for web bookings.
/// Early check-in is offered for a slot only when the guest of the previous slot leaves early
/// and cleaning ends before this slot starts, and the previous slot cannot be sold online any more.
/// Late checkout is the mirror case at the slot's end.
/// Occupancy passed in must already include the turnover (cleaning) buffer around bookings.
/// </summary>
public static class StayExtensionPolicy
{
    public const int FeeBlockMinutes = 30;
    public const int MinimumShiftMinutes = 30;
    public const int RoundMinutes = 15;

    public static DateTime? EarliestCheckIn(
        DateTime slotStartUtc,
        AvailabilityRangeDto? previousSlot,
        IReadOnlyList<AvailabilityOccupancyInput> occupancy,
        int minimumRemainingMinutes,
        DateTime notBeforeUtc,
        SlotOverlapLockSettings? overlapLock = null)
    {
        if (previousSlot is null || previousSlot.EndUtc > slotStartUtc) return null;
        var before = occupancy.Where(x => x.StartUtc < slotStartUtc && x.EndUtc > previousSlot.StartUtc).ToList();
        if (before.Count == 0) return null;
        var earliest = RoundUp(Max(before.Max(x => x.EndUtc), notBeforeUtc));
        if (earliest > slotStartUtc.AddMinutes(-MinimumShiftMinutes)) return null;
        if (IsSellableOnline(previousSlot, occupancy, minimumRemainingMinutes, overlapLock)) return null;
        return earliest;
    }

    public static DateTime? LatestCheckOut(
        DateTime slotEndUtc,
        AvailabilityRangeDto? nextSlot,
        IReadOnlyList<AvailabilityOccupancyInput> occupancy,
        int minimumRemainingMinutes,
        SlotOverlapLockSettings? overlapLock = null)
    {
        if (nextSlot is null || nextSlot.StartUtc < slotEndUtc) return null;
        var after = occupancy.Where(x => x.EndUtc > slotEndUtc && x.StartUtc < nextSlot.EndUtc).ToList();
        if (after.Count == 0) return null;
        var latest = RoundDown(after.Min(x => x.StartUtc));
        if (latest < slotEndUtc.AddMinutes(MinimumShiftMinutes)) return null;
        if (IsSellableOnline(nextSlot, occupancy, minimumRemainingMinutes, overlapLock)) return null;
        return latest;
    }

    /// <summary>Every started 30 minutes beyond the booked slots' length costs one block.</summary>
    public static decimal Fee(DateTime checkInUtc, DateTime checkOutUtc, TimeSpan nominalLength, decimal pricePerHalfHour)
    {
        var extra = checkOutUtc - checkInUtc - nominalLength;
        if (extra <= TimeSpan.Zero || pricePerHalfHour <= 0) return 0;
        var blocks = (long)Math.Ceiling(extra.TotalMinutes / FeeBlockMinutes - 1e-9);
        return blocks * pricePerHalfHour;
    }

    public static string Describe(DateTime checkInUtc, DateTime checkOutUtc, DateTime nominalStartUtc, DateTime nominalEndUtc, decimal fee, TimeZoneInfo timeZone)
    {
        string Local(DateTime value) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(value, DateTimeKind.Utc), timeZone).ToString("HH:mm");
        var parts = new List<string>();
        if (checkInUtc < nominalStartUtc) parts.Add($"Nhận sớm {Duration(nominalStartUtc - checkInUtc)} (nhận {Local(checkInUtc)})");
        if (checkOutUtc > nominalEndUtc) parts.Add($"Trả muộn {Duration(checkOutUtc - nominalEndUtc)} (trả {Local(checkOutUtc)})");
        else if (checkOutUtc < nominalEndUtc) parts.Add($"trả sớm lúc {Local(checkOutUtc)}");
        var feeText = fee > 0 ? $", phụ thu +{fee.ToString("#,0", System.Globalization.CultureInfo.GetCultureInfo("vi-VN"))}đ" : ", không phụ thu";
        return $"Đặt web giờ linh động: {string.Join(", ", parts)}{feeText}.";
    }

    public static string Duration(TimeSpan value)
    {
        var minutes = (int)Math.Round(value.TotalMinutes);
        var hours = minutes / 60;
        var rest = minutes % 60;
        return hours == 0 ? $"{rest} phút" : rest == 0 ? $"{hours} tiếng" : $"{hours} tiếng {rest} phút";
    }

    private static bool IsSellableOnline(AvailabilityRangeDto slot, IReadOnlyList<AvailabilityOccupancyInput> occupancy, int minimumRemainingMinutes,
        SlotOverlapLockSettings? overlapLock)
    {
        var projection = AvailabilityIntervalProjector.Project(slot.StartUtc, slot.EndUtc, occupancy);
        return projection.Free.Count == 1 &&
               !PublicRemainingTimePolicy.IsTooShort(slot.StartUtc, slot.EndUtc, projection.Free[0], minimumRemainingMinutes, overlapLock);
    }

    private static DateTime Max(DateTime left, DateTime right) => left > right ? left : right;

    private static DateTime RoundUp(DateTime value)
    {
        var step = TimeSpan.FromMinutes(RoundMinutes).Ticks;
        var remainder = value.Ticks % step;
        return remainder == 0 ? value : new DateTime(value.Ticks - remainder + step, value.Kind);
    }

    private static DateTime RoundDown(DateTime value)
    {
        var step = TimeSpan.FromMinutes(RoundMinutes).Ticks;
        return new DateTime(value.Ticks - value.Ticks % step, value.Kind);
    }
}
