namespace DeLong.Web.Domain.Entities;

public sealed class PropertyPricingSettings : EntityBase
{
    public Guid PropertyId { get; set; }
    public Property Property { get; set; } = null!;
    public bool ThreeSlotDiscountEnabled { get; set; } = true;
    public int ThreeSlotCount { get; set; } = 3;
    public decimal ThreeSlotDiscountPercent { get; set; } = 10;
    // VND taken off the combo total; null = discount by ThreeSlotDiscountPercent instead.
    public decimal? ThreeSlotDiscountAmount { get; set; }
    // Giá cả ngày applies when every daytime slot is booked (overnight not required).
    public bool FullDayDaytimeOnly { get; set; }
    // Price by how many consecutive slots a booking holds: 3 = giá cả ngày minus the combo discount,
    // 4 = giá cả ngày, each slot after the 4th adds one daytime slot price (overnight included).
    public bool SlotPackagePricing { get; set; }
    public int WeekendDayMask { get; set; } = (1 << (int)DayOfWeek.Saturday) | (1 << (int)DayOfWeek.Sunday);
    public Guid? UpdatedByUserId { get; set; }
}
