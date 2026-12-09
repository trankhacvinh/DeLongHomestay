using DeLong.Web.Features.Operations;

namespace DeLong.Web.Features.PublicBooking;

public static class PublicRemainingTimePolicy
{
    /// <summary>
    /// True when a partly taken slot must not be sold online: either the branch locks every slot a booking
    /// runs into (<paramref name="overlapLock"/>), or the free part left is at most <paramref name="minimumMinutes"/>.
    /// An untouched slot is never blocked.
    /// </summary>
    public static bool IsTooShort(DateTime nominalStartUtc, DateTime nominalEndUtc, AvailabilityRangeDto free, int minimumMinutes,
        SlotOverlapLockSettings? overlapLock = null) =>
        IsLockedByOverlap(nominalStartUtc, nominalEndUtc, free, overlapLock) ||
        minimumMinutes > 0 && (free.StartUtc > nominalStartUtc || free.EndUtc < nominalEndUtc) &&
        free.EndUtc - free.StartUtc <= TimeSpan.FromMinutes(minimumMinutes);

    /// <summary>
    /// True when the branch locks whole slots and a booking (with its cleaning buffer) takes more than the
    /// tolerated minutes off the start and/or end of the slot.
    /// </summary>
    public static bool IsLockedByOverlap(DateTime nominalStartUtc, DateTime nominalEndUtc, AvailabilityRangeDto free,
        SlotOverlapLockSettings? overlapLock)
    {
        if (overlapLock is not { Enabled: true }) return false;
        var lost = (free.StartUtc > nominalStartUtc ? free.StartUtc - nominalStartUtc : TimeSpan.Zero) +
                   (free.EndUtc < nominalEndUtc ? nominalEndUtc - free.EndUtc : TimeSpan.Zero);
        return lost > TimeSpan.FromMinutes(Math.Max(0, overlapLock.ToleranceMinutes));
    }
}
