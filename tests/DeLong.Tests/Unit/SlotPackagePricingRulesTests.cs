using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Pricing;
using Xunit;

namespace DeLong.Tests.Unit;

// The Chilling rule, Tropical: 250k a daytime slot, 380k overnight, giá cả ngày 730k, combo discount 80k.
public sealed class SlotPackagePricingRulesTests
{
    private static readonly DateOnly Monday = new(2027, 1, 4);
    private static readonly PricingSelectionInput Daytime = new(Monday, 0, Guid.NewGuid(), "Ca 1", 250000m, true, null);
    private static readonly PropertyPricingSettings Settings = new() { ThreeSlotDiscountEnabled = true, ThreeSlotCount = 3, ThreeSlotDiscountAmount = 80000m, SlotPackagePricing = true };

    [Theory]
    [InlineData(new[] { 250, 250, 250 }, 650)]
    [InlineData(new[] { 250, 250, 380 }, 650)]
    [InlineData(new[] { 250, 250, 250, 380 }, 730)]
    [InlineData(new[] { 250, 250, 380, 250 }, 730)]
    [InlineData(new[] { 250, 250, 250, 380, 250 }, 980)]
    [InlineData(new[] { 250, 250, 250, 380, 250, 250, 250 }, 1480)]
    [InlineData(new[] { 250, 250, 250, 380, 250, 250, 250, 380 }, 1730)]
    public void Total_depends_only_on_how_many_slots(int[] listPrices, int expected)
    {
        var result = SlotPackagePricingRules.Apply(Listed(listPrices), Settings, 730000m, true, null, Daytime);

        Assert.Equal(expected * 1000m, result!.TotalBeforeVoucher);
        Assert.Equal(result.RoomAmount, result.Segments.Sum(x => x.AppliedAmount));
        Assert.All(result.Segments, x => Assert.Equal($"package-{listPrices.Length}", x.PricingRule));
    }

    [Fact]
    public void Percent_discount_is_taken_from_the_full_day_price()
    {
        var settings = new PropertyPricingSettings { ThreeSlotDiscountEnabled = true, ThreeSlotCount = 3, ThreeSlotDiscountPercent = 10m };

        var result = SlotPackagePricingRules.Apply(Listed([250, 250, 250]), settings, 730000m, true, null, Daytime);

        Assert.Equal(657000m, result!.TotalBeforeVoucher);
    }

    [Fact]
    public void Special_day_surcharge_is_added_on_top()
    {
        var listed = Listed([250, 250, 250, 380], surchargePercent: 20m);

        var result = SlotPackagePricingRules.Apply(listed, Settings, 730000m, true, null, Daytime);

        Assert.Equal(730000m, result!.RoomAmount);
        Assert.Equal(876000m, result.TotalBeforeVoucher);
    }

    [Fact]
    public void No_full_day_price_falls_back_to_normal_pricing()
    {
        Assert.Null(SlotPackagePricingRules.Apply(Listed([250, 250, 250, 380]), Settings, null, true, null, Daytime));
    }

    private static BookingPricingResult Listed(int[] thousands, decimal surchargePercent = 0m)
    {
        var segments = thousands.Select((x, index) => new PricingSelectionResult(
            Monday.AddDays(index / 4), Guid.NewGuid(), x * 1000m, x * 1000m, 0m, 0m, 0m,
            PricingDayProfile.Weekday, null, null, surchargePercent, "weekday")).ToList();
        var room = segments.Sum(x => x.AppliedAmount);
        return new BookingPricingResult(segments, room, 0m, room);
    }
}
