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
    public int WeekendDayMask { get; set; } = (1 << (int)DayOfWeek.Saturday) | (1 << (int)DayOfWeek.Sunday);
    public Guid? UpdatedByUserId { get; set; }
}
