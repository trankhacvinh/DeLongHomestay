using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;

namespace DeLong.Web.Features.Pricing;

// Branch option "giá theo số khung": a booking of N consecutive slots costs
// N = 3: giá cả ngày minus the combo discount; N = 4: giá cả ngày; N > 4: giá cả ngày + one daytime slot price per extra slot.
// Fewer than 3 slots keep list prices (caller does not call this). Special-day surcharge is added on top per slot.
public static class SlotPackagePricingRules
{
    public static BookingPricingResult? Apply(
        BookingPricingResult listed,
        PropertyPricingSettings settings,
        decimal? weekdayFullDayPrice,
        bool useWeekdayFullDayPriceOnWeekend,
        decimal? weekendFullDayPrice,
        PricingSelectionInput daytimeRate)
    {
        var segments = listed.Segments;
        if (segments.Count < 3) return null;
        var firstProfile = segments[0].DayProfile;
        var fullDay = firstProfile == PricingDayProfile.Weekend && !useWeekdayFullDayPriceOnWeekend ? weekendFullDayPrice : weekdayFullDayPrice;
        if (fullDay is not > 0) return null;

        decimal total;
        string rule;
        if (segments.Count == 3)
        {
            var discount = !settings.ThreeSlotDiscountEnabled ? 0m
                : settings.ThreeSlotDiscountAmount ?? decimal.Round(fullDay.Value * settings.ThreeSlotDiscountPercent / 100m, 0, MidpointRounding.AwayFromZero);
            total = Math.Max(0, fullDay.Value - discount);
            rule = "package-3";
        }
        else
        {
            total = fullDay.Value + segments.Skip(4).Sum(x => DaytimePrice(daytimeRate, x.DayProfile));
            rule = $"package-{segments.Count}";
        }

        var weights = segments.Select(x => x.ListPrice).ToArray();
        var applied = Allocate(weights, total);
        // Round the surcharge once for the booking, then spread it, so the total has no per-slot rounding drift.
        var surchargeWeights = segments.Select((x, index) => applied[index] * x.SpecialSurchargePercent / 100m).ToArray();
        var surcharges = Allocate(surchargeWeights, decimal.Round(surchargeWeights.Sum(), 0, MidpointRounding.AwayFromZero));
        var output = segments.Select((x, index) => x with
        {
            AppliedAmount = applied[index], SpecialSurchargeAmount = surcharges[index], ComboDiscountPercent = 0,
            ComboDiscountAmount = x.ListPrice - applied[index], PricingRule = rule
        }).ToList();
        var roomAmount = output.Sum(x => x.AppliedAmount);
        var surchargeAmount = output.Sum(x => x.SpecialSurchargeAmount);
        return new BookingPricingResult(output, roomAmount, surchargeAmount, roomAmount + surchargeAmount);
    }

    private static decimal DaytimePrice(PricingSelectionInput rate, PricingDayProfile profile) =>
        profile == PricingDayProfile.Weekend && !rate.UseWeekdayPriceOnWeekend && rate.WeekendPrice is > 0 ? rate.WeekendPrice.Value : rate.WeekdayPrice;

    private static decimal[] Allocate(decimal[] weights, decimal total)
    {
        var output = new decimal[weights.Length];
        var totalWeight = weights.Sum();
        var allocated = 0m;
        for (var index = 0; index < output.Length; index++)
        {
            output[index] = index == output.Length - 1
                ? total - allocated
                : totalWeight > 0
                    ? decimal.Round(total * weights[index] / totalWeight, 0, MidpointRounding.AwayFromZero)
                    : decimal.Round(total / output.Length, 0, MidpointRounding.AwayFromZero);
            allocated += output[index];
        }
        return output;
    }
}
