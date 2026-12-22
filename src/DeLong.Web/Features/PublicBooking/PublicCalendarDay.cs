namespace DeLong.Web.Features.PublicBooking;

/// <summary>
/// The guest-facing "today" of a branch. Yesterday's row stays on the public calendar (and can still be
/// booked) until a set number of minutes after local midnight, so a guest arriving at 01:00 can still
/// take last night's overnight slot. Slots of that carried-over day that have already ended are not sold.
/// </summary>
public static class PublicCalendarDay
{
    public const int DefaultRolloverMinutes = 120;
    public const int MaxRolloverMinutes = 720;

    public static DateOnly Today(TimeZoneInfo timeZone, int rolloverMinutes, DateTime nowUtc)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(nowUtc, timeZone);
        var minutes = Math.Clamp(rolloverMinutes, 0, MaxRolloverMinutes);
        return DateOnly.FromDateTime(local.AddMinutes(-minutes));
    }

    /// <summary>True for a slot on a day before the real local date that already ended (or a day already rolled away).</summary>
    public static bool IsClosed(DateOnly slotDate, DateTime slotEndUtc, DateOnly publicToday, DateOnly realToday, DateTime nowUtc) =>
        slotDate < publicToday || (slotDate < realToday && slotEndUtc <= nowUtc);
}
