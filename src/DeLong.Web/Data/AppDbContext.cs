using DeLong.Web.Common.Persistence;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Identity;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using DeLong.Web.Features.PublicBooking;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Data;

public sealed class AppDbContext
    : IdentityDbContext<ApplicationUser, IdentityRole<Guid>, Guid>
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options) { }

    public DbSet<DataQualityIssue> DataQualityIssues => Set<DataQualityIssue>();
    public DbSet<Property> Properties => Set<Property>();
    public DbSet<Room> Rooms => Set<Room>();
    public DbSet<RoomBookingBlock> RoomBookingBlocks => Set<RoomBookingBlock>();
    public DbSet<RoomRate> RoomRates => Set<RoomRate>();
    public DbSet<RoomImage> RoomImages => Set<RoomImage>();
    public DbSet<Amenity> Amenities => Set<Amenity>();
    public DbSet<RoomAmenity> RoomAmenities => Set<RoomAmenity>();
    public DbSet<AmenityPreset> AmenityPresets => Set<AmenityPreset>();
    public DbSet<AmenityPresetItem> AmenityPresetItems => Set<AmenityPresetItem>();
    public DbSet<RoomTag> RoomTags => Set<RoomTag>();
    public DbSet<RoomTagAssignment> RoomTagAssignments => Set<RoomTagAssignment>();
    public DbSet<RoomHighlight> RoomHighlights => Set<RoomHighlight>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<Booking> Bookings => Set<Booking>();
    public DbSet<BookingRateSegment> BookingRateSegments => Set<BookingRateSegment>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<BookingCancellation> BookingCancellations => Set<BookingCancellation>();
    public DbSet<PropertySePaySettings> PropertySePaySettings => Set<PropertySePaySettings>();
    public DbSet<SePayTransaction> SePayTransactions => Set<SePayTransaction>();
    public DbSet<Pay2SPaymentIntent> Pay2SPaymentIntents => Set<Pay2SPaymentIntent>();
    public DbSet<PropertyPay2SSettings> PropertyPay2SSettings => Set<PropertyPay2SSettings>();
    public DbSet<Expense> Expenses => Set<Expense>();
    public DbSet<CashReceipt> CashReceipts => Set<CashReceipt>();
    public DbSet<Employee> Employees => Set<Employee>();
    public DbSet<EmployeeSalaryRate> EmployeeSalaryRates => Set<EmployeeSalaryRate>();
    public DbSet<AttendanceEntry> AttendanceEntries => Set<AttendanceEntry>();
    public DbSet<PayrollAdjustment> PayrollAdjustments => Set<PayrollAdjustment>();
    public DbSet<PayrollHoliday> PayrollHolidays => Set<PayrollHoliday>();
    public DbSet<PayrollPolicy> PayrollPolicies => Set<PayrollPolicy>();
    public DbSet<PayrollPeriod> PayrollPeriods => Set<PayrollPeriod>();
    public DbSet<PayrollTransaction> PayrollTransactions => Set<PayrollTransaction>();
    public DbSet<InventoryWarehouse> InventoryWarehouses => Set<InventoryWarehouse>();
    public DbSet<InventoryUnit> InventoryUnits => Set<InventoryUnit>();
    public DbSet<InventoryItem> InventoryItems => Set<InventoryItem>();
    public DbSet<InventoryDocument> InventoryDocuments => Set<InventoryDocument>();
    public DbSet<InventoryDocumentLine> InventoryDocumentLines => Set<InventoryDocumentLine>();
    public DbSet<InventoryImport> InventoryImports => Set<InventoryImport>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<UserPropertyAccess> UserPropertyAccesses => Set<UserPropertyAccess>();
    public DbSet<PropertyGalleryItem> PropertyGalleryItems => Set<PropertyGalleryItem>();
    public DbSet<BlogPost> BlogPosts => Set<BlogPost>();
    public DbSet<GlobalEditorialShowcase> GlobalEditorialShowcases => Set<GlobalEditorialShowcase>();
    public DbSet<PropertyNotification> PropertyNotifications => Set<PropertyNotification>();
    public DbSet<PropertyNotificationRead> PropertyNotificationReads => Set<PropertyNotificationRead>();
    public DbSet<PropertyNotificationSettings> PropertyNotificationSettings => Set<PropertyNotificationSettings>();
    public DbSet<NotificationEmailOutbox> NotificationEmailOutbox => Set<NotificationEmailOutbox>();
    public DbSet<NotificationTelegramOutbox> NotificationTelegramOutbox => Set<NotificationTelegramOutbox>();
    public DbSet<BookingGuestGuideEmail> BookingGuestGuideEmails => Set<BookingGuestGuideEmail>();
    public DbSet<MediaAsset> MediaAssets => Set<MediaAsset>();
    public DbSet<CustomerAccountLink> CustomerAccountLinks => Set<CustomerAccountLink>();
    public DbSet<CustomerAccountSettings> CustomerAccountSettings => Set<CustomerAccountSettings>();
    public DbSet<CustomerAccountTermsAcceptance> CustomerAccountTermsAcceptances => Set<CustomerAccountTermsAcceptance>();
    public DbSet<LoyaltyLedgerEntry> LoyaltyLedgerEntries => Set<LoyaltyLedgerEntry>();
    public DbSet<RoomConditionReport> RoomConditionReports => Set<RoomConditionReport>();
    public DbSet<RoomConditionReportImage> RoomConditionReportImages => Set<RoomConditionReportImage>();
    public DbSet<RoomConditionTag> RoomConditionTags => Set<RoomConditionTag>();
    public DbSet<Voucher> Vouchers => Set<Voucher>();
    public DbSet<VoucherRedemption> VoucherRedemptions => Set<VoucherRedemption>();
    public DbSet<VoucherEmailDelivery> VoucherEmailDeliveries => Set<VoucherEmailDelivery>();
    public DbSet<PropertyPricingSettings> PropertyPricingSettings => Set<PropertyPricingSettings>();
    public DbSet<SpecialPricingDay> SpecialPricingDays => Set<SpecialPricingDay>();
    public DbSet<PropertyAiProfile> PropertyAiProfiles => Set<PropertyAiProfile>();
    public DbSet<AiConversation> AiConversations => Set<AiConversation>();
    public DbSet<AiMessage> AiMessages => Set<AiMessage>();
    public DbSet<AiAttachment> AiAttachments => Set<AiAttachment>();
    public DbSet<AiUsageRecord> AiUsageRecords => Set<AiUsageRecord>();
    public DbSet<AiChangeProposal> AiChangeProposals => Set<AiChangeProposal>();
    public DbSet<PropertyAiKnowledgeSnapshot> PropertyAiKnowledgeSnapshots => Set<PropertyAiKnowledgeSnapshot>();
    public DbSet<AiResponseCache> AiResponseCache => Set<AiResponseCache>();
    public DbSet<AiConversationSummary> AiConversationSummaries => Set<AiConversationSummary>();
    public DbSet<AiToolExecutionLog> AiToolExecutionLogs => Set<AiToolExecutionLog>();
    public DbSet<AiBookingDraft> AiBookingDrafts => Set<AiBookingDraft>();
    public DbSet<PropertyMessengerSettings> PropertyMessengerSettings => Set<PropertyMessengerSettings>();
    public DbSet<MessengerConversation> MessengerConversations => Set<MessengerConversation>();
    public DbSet<AiUsageReservation> AiUsageReservations => Set<AiUsageReservation>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<DataQualityIssue>(entity =>
        {
            entity.Property(x => x.Fingerprint).HasMaxLength(160);
            entity.Property(x => x.Rule).HasMaxLength(50);
            entity.Property(x => x.Severity).HasMaxLength(20);
            entity.Property(x => x.Title).HasMaxLength(240);
            entity.Property(x => x.Status).HasMaxLength(20);
            entity.Property(x => x.ReviewNote).HasMaxLength(1000);
            entity.Property(x => x.EvidenceHash).HasMaxLength(64);
            entity.HasIndex(x => new { x.PropertyId, x.Fingerprint }).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.IsDetected, x.Status });
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<PropertyAiProfile>(entity =>
        {
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.Property(x => x.Provider).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.Model).HasMaxLength(120).IsRequired();
            entity.Property(x => x.ProtectedApiKey).HasMaxLength(4000).IsRequired();
            entity.Property(x => x.MonthlyBudgetUsd).HasPrecision(18, 4);
            entity.Property(x => x.InputCostPerMillionTokensUsd).HasPrecision(18, 6);
            entity.Property(x => x.OutputCostPerMillionTokensUsd).HasPrecision(18, 6);
            entity.Property(x => x.BudgetWarningPercent).HasDefaultValue(80);
            entity.Property(x => x.AdminBudgetReservePercent).HasDefaultValue(30);
            entity.Property(x => x.PublicRequestsPerMinute).HasDefaultValue(10);
            entity.Property(x => x.PublicRequestsPerDay).HasDefaultValue(100);
            entity.HasOne(x => x.Property).WithOne().HasForeignKey<PropertyAiProfile>(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.ToTable(t =>
            {
                t.HasCheckConstraint("ck_property_ai_profiles_max_output_tokens", "max_output_tokens BETWEEN 128 AND 32000");
                t.HasCheckConstraint("ck_property_ai_profiles_monthly_token_limit", "monthly_token_limit >= 0");
                t.HasCheckConstraint("ck_property_ai_profiles_monthly_budget_usd", "monthly_budget_usd >= 0");
                t.HasCheckConstraint("ck_property_ai_profiles_token_costs", "input_cost_per_million_tokens_usd >= 0 AND output_cost_per_million_tokens_usd >= 0");
                t.HasCheckConstraint("ck_property_ai_profiles_budget_warning_percent", "budget_warning_percent BETWEEN 1 AND 100");
                t.HasCheckConstraint("ck_property_ai_profiles_admin_budget_reserve_percent", "admin_budget_reserve_percent BETWEEN 0 AND 100");
                t.HasCheckConstraint("ck_property_ai_profiles_public_request_limits", "public_requests_per_minute BETWEEN 1 AND 1000 AND public_requests_per_day BETWEEN 1 AND 1000000");
            });
        });
        modelBuilder.Entity<AiConversation>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.UserId, x.UpdatedAtUtc });
            entity.Property(x => x.Title).HasMaxLength(200).IsRequired();
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        });
        modelBuilder.Entity<AiMessage>(entity =>
        {
            entity.HasIndex(x => new { x.ConversationId, x.CreatedAtUtc });
            entity.Property(x => x.Role).HasMaxLength(20).IsRequired();
            entity.Property(x => x.Content).HasMaxLength(16000).IsRequired();
            entity.Property(x => x.ToolName).HasMaxLength(100);
            entity.HasOne(x => x.Conversation).WithMany(x => x.Messages).HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<AiAttachment>(entity =>
        {
            entity.HasIndex(x => new { x.ConversationId, x.CreatedAtUtc });
            entity.Property(x => x.FileName).HasMaxLength(240).IsRequired();
            entity.Property(x => x.ContentType).HasMaxLength(120).IsRequired();
            entity.Property(x => x.ExtractedText).HasMaxLength(100000);
            entity.Property(x => x.Content).IsRequired();
            entity.HasOne(x => x.Conversation).WithMany(x => x.Attachments).HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.UploadedByUserId).OnDelete(DeleteBehavior.Restrict);
        });
        modelBuilder.Entity<AiBookingDraft>(entity =>
        {
            entity.HasIndex(x => x.TokenHash).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.ExpiresAtUtc });
            entity.Property(x => x.TokenHash).HasMaxLength(64).IsRequired();
            entity.Property(x => x.StateJson).HasColumnType("jsonb").IsRequired();
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<AiUsageRecord>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.CreatedAtUtc });
            entity.Property(x => x.Provider).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.Audience).HasConversion<string>().HasMaxLength(20).HasDefaultValue(AiAudience.Admin).IsRequired();
            entity.Property(x => x.Model).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Operation).HasMaxLength(80).IsRequired();
            entity.Property(x => x.ErrorCode).HasMaxLength(120);
            entity.Property(x => x.EstimatedCostUsd).HasPrecision(18, 8);
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.SetNull);
            entity.HasOne<AiConversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.SetNull);
        });
        modelBuilder.Entity<AiUsageReservation>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.ExpiresAtUtc });
            entity.Property(x => x.Audience).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.ReservedCostUsd).HasPrecision(18, 8);
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.ToTable(t =>
            {
                t.HasCheckConstraint("ck_ai_usage_reservations_reserved_tokens", "reserved_tokens >= 0");
                t.HasCheckConstraint("ck_ai_usage_reservations_reserved_cost_usd", "reserved_cost_usd >= 0");
            });
        });
        modelBuilder.Entity<PropertyAiKnowledgeSnapshot>(entity =>
        {
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.Property(x => x.ContentJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.ContentHash).HasMaxLength(64).IsRequired();
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<AiResponseCache>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.Audience, x.CacheKey }).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.InvalidationTag, x.ExpiresAtUtc });
            entity.Property(x => x.Audience).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.CacheKey).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Intent).HasMaxLength(120).IsRequired();
            entity.Property(x => x.ParametersJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.ResponseJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.InvalidationTag).HasMaxLength(80).IsRequired();
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<AiConversationSummary>(entity =>
        {
            entity.HasIndex(x => x.ConversationId).IsUnique();
            entity.Property(x => x.Summary).HasMaxLength(12000).IsRequired();
            entity.HasOne<AiConversation>().WithOne().HasForeignKey<AiConversationSummary>(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<AiToolExecutionLog>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.CreatedAtUtc });
            entity.Property(x => x.Audience).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.ToolName).HasMaxLength(100).IsRequired();
            entity.Property(x => x.ParametersJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.ErrorCode).HasMaxLength(120);
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<AiConversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.SetNull);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.SetNull);
        });
        modelBuilder.Entity<AiChangeProposal>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.Status, x.ExpiresAtUtc });
            entity.Property(x => x.Type).HasConversion<string>().HasMaxLength(50).IsRequired();
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.Summary).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.PayloadJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.FailureReason).HasMaxLength(2000);
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.AppliedByUserId).OnDelete(DeleteBehavior.SetNull);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.RejectedByUserId).OnDelete(DeleteBehavior.SetNull);
            entity.HasOne<AiConversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Property>(entity =>
        {
            entity.Property(x => x.PublicMinimumRemainingMinutes).HasDefaultValue(120).HasSentinel(-1);
            entity.Property(x => x.PublicCalendarMobileAllRooms).HasDefaultValue(true);
            entity.Property(x => x.PublicCalendarDayRolloverMinutes).HasDefaultValue(PublicCalendarDay.DefaultRolloverMinutes).HasSentinel(-1);
            entity.HasIndex(x => x.Code).IsUnique();
            entity.Property(x => x.Code).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Name).HasMaxLength(200).IsRequired();
            entity.Property(x => x.TimeZoneId).HasMaxLength(100).IsRequired();
            entity.Property(x => x.HousekeepingBeforeCheckInMinutes).HasDefaultValue(0).IsRequired();
            entity.Property(x => x.HousekeepingAfterCheckOutMinutes).HasDefaultValue(0).IsRequired();
            entity.Property(x => x.HousekeepingStaggerEnabled).HasDefaultValue(false);
            entity.Property(x => x.HousekeepingCleaningMinutes).HasDefaultValue(30);
            entity.Property(x => x.HousekeepingWorkerCount).HasDefaultValue(1);
            entity.Property(x => x.HousekeepingMaxAdvanceMinutes).HasDefaultValue(30);
            entity.Property(x => x.HousekeepingWorkStart).HasColumnType("time without time zone");
            entity.Property(x => x.HousekeepingWorkEnd).HasColumnType("time without time zone");
            entity.Property(x => x.AutomaticCheckInEnabled).HasDefaultValue(true).IsRequired();
            entity.Property(x => x.AutomaticCheckOutEnabled).HasDefaultValue(true).IsRequired();
            entity.ToTable(table =>
            {
                table.HasCheckConstraint(
                    "ck_properties_housekeeping_before_check_in_minutes",
                    "housekeeping_before_check_in_minutes BETWEEN 0 AND 1440");
                table.HasCheckConstraint(
                    "ck_properties_housekeeping_after_check_out_minutes",
                    "housekeeping_after_check_out_minutes BETWEEN 0 AND 1440");
            });
        });

        modelBuilder.Entity<Room>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.Code }).IsUnique();
            entity.Property(x => x.Code).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Name).HasMaxLength(200).IsRequired();
            entity.Property(x => x.IsBookingLocked).HasDefaultValue(false).IsRequired();
            entity.Property(x => x.BookingLockReason).HasMaxLength(500);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.BookingLockedByUserId).OnDelete(DeleteBehavior.SetNull);
            entity.Property(x => x.FullDayPrice).HasPrecision(18, 2);
            entity.Property(x => x.WeekendFullDayPrice).HasPrecision(18, 2);
            entity.Property(x => x.UseWeekdayFullDayPriceOnWeekend).HasDefaultValue(true).IsRequired();
            entity.Property(x => x.HousekeepingStatus).HasConversion<string>().HasMaxLength(20).HasDefaultValue(HousekeepingStatus.Clean).IsRequired();
            entity.HasOne(x => x.Property).WithMany(x => x.Rooms).HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<RoomConditionReport>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.CreatedAtUtc });
            entity.HasIndex(x => new { x.RoomId, x.CreatedAtUtc });
            entity.Property(x => x.InspectionType).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.Severity).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.Rating).HasDefaultValue(5).IsRequired();
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.Content).HasMaxLength(4000).IsRequired();
            entity.Property(x => x.TagsJson).HasColumnType("jsonb").IsRequired();
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Room).WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<ApplicationUser>().WithMany().HasForeignKey(x => x.ReportedByUserId).OnDelete(DeleteBehavior.Restrict);
            entity.ToTable(table => table.HasCheckConstraint("ck_room_condition_reports_rating", "rating BETWEEN 1 AND 5"));
        });

        modelBuilder.Entity<RoomConditionReportImage>(entity =>
        {
            entity.HasIndex(x => new { x.ReportId, x.SortOrder });
            entity.Property(x => x.OriginalFileName).HasMaxLength(300).IsRequired();
            entity.Property(x => x.OriginalStoragePath).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.LargePath).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.CardPath).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.ThumbnailPath).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.ContentType).HasMaxLength(100).IsRequired();
            entity.Property(x => x.IsVideo).HasDefaultValue(false).IsRequired();
            entity.HasOne(x => x.Report).WithMany(x => x.Images).HasForeignKey(x => x.ReportId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<RoomConditionTag>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.NormalizedName }).IsUnique();
            entity.Property(x => x.Name).HasMaxLength(120).IsRequired();
            entity.Property(x => x.NormalizedName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Category).HasMaxLength(80).IsRequired();
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<RoomRate>(entity =>
        {
            entity.Property(x => x.Name).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Type).HasConversion<string>().HasMaxLength(20).HasDefaultValue(RoomRateType.TimeSlot).IsRequired();
            entity.Property(x => x.Price).HasPrecision(18, 2);
            entity.Property(x => x.WeekendPrice).HasPrecision(18, 2);
            entity.Property(x => x.UseWeekdayPriceOnWeekend).HasDefaultValue(true).IsRequired();
            entity.HasOne(x => x.Room).WithMany(x => x.Rates).HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Customer>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.NormalizedPhone }).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.Name });
            entity.Property(x => x.Name).HasMaxLength(200).IsRequired();
            entity.Property(x => x.Phone).HasMaxLength(30).IsRequired();
            entity.Property(x => x.NormalizedPhone).HasMaxLength(30).IsRequired();
            entity.Property(x => x.Email).HasMaxLength(254);
            entity.Property(x => x.IdentityNumber).HasMaxLength(100);
            entity.Property(x => x.Note).HasMaxLength(2000);
            entity.Property(x => x.BlacklistReason).HasMaxLength(1000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.ToTable(table => table.HasCheckConstraint(
                "ck_customers_blacklist_state",
                "NOT is_blocked OR (is_blacklisted AND blacklist_reason IS NOT NULL AND length(btrim(blacklist_reason)) > 0)"));
        });

        modelBuilder.Entity<CustomerAccountLink>(entity =>
        {
            entity.HasKey(x => new { x.UserId, x.PropertyId, x.CustomerId });
            entity.HasIndex(x => new { x.UserId, x.PropertyId }).IsUnique();
            entity.HasIndex(x => x.CustomerId).IsUnique();
            entity.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Customer).WithMany().HasForeignKey(x => x.CustomerId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<CustomerAccountSettings>(entity =>
        {
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.Property(x => x.LoyaltySpendPerPoint).HasDefaultValue(10_000).IsRequired();
            entity.Property(x => x.BenefitText).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.TermsTitle).HasMaxLength(240).IsRequired();
            entity.Property(x => x.TermsHtml).HasColumnType("text").IsRequired();
            entity.HasOne(x => x.Property).WithOne().HasForeignKey<CustomerAccountSettings>(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.ToTable(table => table.HasCheckConstraint("ck_customer_account_settings_spend_per_point", "loyalty_spend_per_point BETWEEN 1 AND 1000000000"));
        });

        modelBuilder.Entity<CustomerAccountTermsAcceptance>(entity =>
        {
            entity.HasIndex(x => new { x.UserId, x.PropertyId, x.TermsVersion }).IsUnique();
            entity.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LoyaltyLedgerEntry>(entity =>
        {
            entity.HasIndex(x => new { x.UserId, x.PropertyId, x.CreatedAtUtc });
            entity.HasIndex(x => x.BookingId).IsUnique().HasFilter("\"booking_id\" IS NOT NULL");
            entity.Property(x => x.Reason).HasMaxLength(500).IsRequired();
            entity.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<Booking>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.Code }).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.Status });
            entity.HasIndex(x => new { x.RoomId, x.CheckInUtc, x.CheckOutUtc });
            entity.HasIndex(x => new { x.PropertyId, x.PublicRequestKey }).IsUnique().HasFilter("\"public_request_key\" IS NOT NULL");
            entity.Property(x => x.Code).HasMaxLength(30).IsRequired();
            entity.Property(x => x.DisplayColor).HasMaxLength(7);
            entity.Property(x => x.ContactName).HasMaxLength(200);
            entity.Property(x => x.ContactEmail).HasMaxLength(254);
            entity.Property(x => x.Type).HasConversion<string>().HasMaxLength(20).HasDefaultValue(BookingType.TimeSlot).IsRequired();
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.RateName).HasMaxLength(100);
            entity.Property(x => x.UnitPrice).HasPrecision(18, 2);
            entity.Property(x => x.RoomAmount).HasPrecision(18, 2);
            entity.Property(x => x.SpecialSurchargeAmount).HasPrecision(18, 2);
            entity.Property(x => x.ExtraAmount).HasPrecision(18, 2);
            entity.Property(x => x.DiscountAmount).HasPrecision(18, 2);
            entity.Property(x => x.Source).HasMaxLength(100);
            entity.Property(x => x.PublicRequestKey).HasMaxLength(100);
            entity.Property(x => x.Note).HasMaxLength(2000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Room).WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Customer).WithMany().HasForeignKey(x => x.CustomerId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.RoomRate).WithMany().HasForeignKey(x => x.RoomRateId).OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<BookingRateSegment>(entity =>
        {
            entity.HasIndex(x => new { x.BookingId, x.SortOrder }).IsUnique();
            entity.HasIndex(x => new { x.RoomRateId, x.ServiceDate });
            entity.Property(x => x.RateName).HasMaxLength(100).IsRequired();
            entity.Property(x => x.ListPrice).HasPrecision(18, 2);
            entity.Property(x => x.AppliedAmount).HasPrecision(18, 2);
            entity.Property(x => x.SpecialSurchargeAmount).HasPrecision(18, 2);
            entity.Property(x => x.ComboDiscountPercent).HasPrecision(5, 2);
            entity.Property(x => x.ComboDiscountAmount).HasPrecision(18, 2);
            entity.Property(x => x.DayProfile).HasConversion<string>().HasMaxLength(20)
                .HasDefaultValue(PricingDayProfile.Weekday).HasSentinel(PricingDayProfile.Automatic).IsRequired();
            entity.Property(x => x.SpecialDayName).HasMaxLength(200);
            entity.Property(x => x.SpecialSurchargePercent).HasPrecision(5, 2);
            entity.Property(x => x.PricingRule).HasMaxLength(60).IsRequired();
            entity.HasOne(x => x.Booking).WithMany(x => x.RateSegments).HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.RoomRate).WithMany().HasForeignKey(x => x.RoomRateId).OnDelete(DeleteBehavior.SetNull);
            entity.HasOne<SpecialPricingDay>().WithMany().HasForeignKey(x => x.SpecialPricingDayId).OnDelete(DeleteBehavior.SetNull);
            entity.ToTable(table =>
            {
                table.HasCheckConstraint("ck_booking_rate_segments_interval", "check_out_utc > check_in_utc");
                table.HasCheckConstraint("ck_booking_rate_segments_amounts", "list_price >= 0 AND applied_amount >= 0");
            });
        });

        modelBuilder.Entity<PropertyPricingSettings>(entity =>
        {
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.Property(x => x.ThreeSlotDiscountPercent).HasPrecision(5, 2);
            entity.Property(x => x.ThreeSlotDiscountAmount).HasPrecision(18, 2);
            entity.Property(x => x.FullDayDaytimeOnly).HasDefaultValue(false);
            entity.Property(x => x.SlotPackagePricing).HasDefaultValue(false);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.ToTable(table =>
            {
                table.HasCheckConstraint("ck_property_pricing_three_slot_count", "three_slot_count BETWEEN 2 AND 20");
                table.HasCheckConstraint("ck_property_pricing_three_slot_discount", "three_slot_discount_percent BETWEEN 0 AND 100");
            });
        });

        modelBuilder.Entity<SpecialPricingDay>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.StartDate, x.EndDate });
            entity.Property(x => x.Name).HasMaxLength(200).IsRequired();
            entity.Property(x => x.Category).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.BasePriceProfile).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.BookingMode).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.SurchargePercent).HasPrecision(5, 2);
            entity.Property(x => x.Note).HasMaxLength(1000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.ToTable(table =>
            {
                table.HasCheckConstraint("ck_special_pricing_days_range", "end_date >= start_date");
                table.HasCheckConstraint("ck_special_pricing_days_surcharge", "surcharge_percent BETWEEN 0 AND 100");
            });
        });

        modelBuilder.Entity<Voucher>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.NormalizedCode }).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.Status, x.StartsAtUtc, x.EndsAtUtc });
            entity.HasIndex(x => x.NormalizedCode).HasFilter("applies_to_all_branches");
            entity.Property(x => x.Code).HasMaxLength(50).IsRequired();
            entity.Property(x => x.NormalizedCode).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(1000);
            entity.Property(x => x.DiscountPercent).HasPrecision(5, 2);
            entity.Property(x => x.AppliesTo).HasConversion<string>().HasMaxLength(80).IsRequired();
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Customer).WithMany().HasForeignKey(x => x.CustomerId).OnDelete(DeleteBehavior.Restrict);
            entity.ToTable(table =>
            {
                table.HasCheckConstraint("ck_vouchers_discount_percent", "discount_percent > 0 AND discount_percent <= 100");
                table.HasCheckConstraint("ck_vouchers_validity", "ends_at_utc > starts_at_utc");
                table.HasCheckConstraint("ck_vouchers_applicability", "applies_to <> 'None'");
                table.HasCheckConstraint("ck_vouchers_total_usage_limit", "total_usage_limit IS NULL OR total_usage_limit > 0");
                table.HasCheckConstraint("ck_vouchers_per_customer_usage_limit", "per_customer_usage_limit IS NULL OR per_customer_usage_limit > 0");
            });
        });

        modelBuilder.Entity<VoucherRedemption>(entity =>
        {
            entity.HasIndex(x => x.BookingId).IsUnique();
            entity.HasIndex(x => new { x.VoucherId, x.Status });
            entity.HasIndex(x => new { x.VoucherId, x.CustomerId, x.Status });
            entity.Property(x => x.VoucherCode).HasMaxLength(50).IsRequired();
            entity.Property(x => x.DiscountPercent).HasPrecision(5, 2);
            entity.Property(x => x.EligibleRoomAmount).HasPrecision(18, 2);
            entity.Property(x => x.DiscountAmount).HasPrecision(18, 2);
            entity.Property(x => x.BookingScope).HasConversion<string>().HasMaxLength(80).IsRequired();
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.ResolutionReason).HasMaxLength(1000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Voucher).WithMany(x => x.Redemptions).HasForeignKey(x => x.VoucherId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Booking).WithOne(x => x.VoucherRedemption).HasForeignKey<VoucherRedemption>(x => x.BookingId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Customer).WithMany().HasForeignKey(x => x.CustomerId).OnDelete(DeleteBehavior.Restrict);
            entity.ToTable(table => table.HasCheckConstraint(
                "ck_voucher_redemptions_amounts",
                "eligible_room_amount >= 0 AND discount_amount >= 0 AND discount_amount <= eligible_room_amount"));
        });

        modelBuilder.Entity<VoucherEmailDelivery>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.VoucherId, x.CreatedAtUtc });
            entity.HasIndex(x => new { x.SentAtUtc, x.NextAttemptAtUtc });
            entity.Property(x => x.RecipientEmail).HasMaxLength(320).IsRequired();
            entity.Property(x => x.Subject).HasMaxLength(300).IsRequired();
            entity.Property(x => x.BodyText).HasColumnType("text").IsRequired();
            entity.Property(x => x.BodyHtml).HasColumnType("text");
            entity.Property(x => x.LastError).HasMaxLength(2000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Voucher).WithMany(x => x.EmailDeliveries).HasForeignKey(x => x.VoucherId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Customer).WithMany().HasForeignKey(x => x.CustomerId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<Payment>(entity =>
        {
            entity.HasIndex(x => new { x.BookingId, x.OccurredAtUtc });
            entity.HasIndex(x => new { x.PropertyId, x.OccurredAtUtc });
            entity.Property(x => x.Type).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.Method).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.Amount).HasPrecision(18, 2);
            entity.Property(x => x.Reference).HasMaxLength(200);
            entity.Property(x => x.Note).HasMaxLength(2000);
            entity.Property(x => x.VoidReason).HasMaxLength(1000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Booking).WithMany(x => x.Payments).HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<PropertyPay2SSettings>(entity =>
        {
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.Property(x => x.PartnerCode).HasMaxLength(100).IsRequired();
            entity.Property(x => x.PartnerName).HasMaxLength(200).IsRequired();
            entity.Property(x => x.AccessKeyProtected).HasColumnType("text").IsRequired();
            entity.Property(x => x.SecretKeyProtected).HasColumnType("text").IsRequired();
            entity.Property(x => x.BankAccountNumber).HasMaxLength(100).IsRequired();
            entity.Property(x => x.BankId).HasMaxLength(30).IsRequired();
            entity.Property(x => x.ApiEndpoint).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.CallbackBaseUrl).HasMaxLength(1000).IsRequired();
            entity.HasOne(x => x.Property).WithOne().HasForeignKey<PropertyPay2SSettings>(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.ToTable(table => table.HasCheckConstraint("ck_property_pay2s_settings_hold_minutes", "hold_minutes BETWEEN 1 AND 60"));
            entity.ToTable(table => table.HasCheckConstraint("ck_property_pay2s_settings_settlement_grace", "settlement_grace_minutes BETWEEN 0 AND 15"));
        });

        modelBuilder.Entity<PropertyMessengerSettings>(entity =>
        {
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.HasIndex(x => x.PageId);
            entity.HasOne<Property>().WithOne().HasForeignKey<PropertyMessengerSettings>(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.Property(x => x.PageId).HasMaxLength(40).IsRequired();
            entity.Property(x => x.AppId).HasMaxLength(40).IsRequired();
            entity.Property(x => x.AppSecretProtected).HasMaxLength(2000).IsRequired();
            entity.Property(x => x.PageAccessTokenProtected).HasMaxLength(4000).IsRequired();
            entity.Property(x => x.VerifyToken).HasMaxLength(80).IsRequired();
            entity.Property(x => x.WelcomeText).HasMaxLength(600).IsRequired();
        });
        modelBuilder.Entity<MessengerConversation>(entity =>
        {
            entity.HasIndex(x => new { x.PageId, x.Psid }).IsUnique();
            entity.HasIndex(x => x.BotPausedUntilUtc);
            entity.Property(x => x.PageId).HasMaxLength(40).IsRequired();
            entity.Property(x => x.Psid).HasMaxLength(40).IsRequired();
            entity.Property(x => x.DraftToken).HasMaxLength(200);
            entity.Property(x => x.PendingText).HasMaxLength(1000);
            entity.Property(x => x.LastInboundMid).HasMaxLength(200);
            entity.Property(x => x.PauseReason).HasMaxLength(40);
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.SetNull);
        });
        modelBuilder.Entity<PropertySePaySettings>(entity =>
        {
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.HasOne<Property>().WithOne().HasForeignKey<PropertySePaySettings>(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.Property(x => x.BankId).HasMaxLength(30);
            entity.Property(x => x.BankAccountNumber).HasMaxLength(100);
            entity.Property(x => x.QrAccountNumber).HasMaxLength(100);
            entity.Property(x => x.AccountHolder).HasMaxLength(200);
            entity.Property(x => x.SubAccount).HasMaxLength(100);
            entity.Property(x => x.MemoPrefix).HasMaxLength(100);
            entity.ToTable(t => t.HasCheckConstraint("ck_sepay_hold", "hold_minutes BETWEEN 1 AND 60 AND settlement_grace_minutes BETWEEN 0 AND 15"));
        });
        modelBuilder.Entity<SePayTransaction>(entity =>
        {
            entity.HasIndex(x => x.TransactionId).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.CreatedAtUtc });
            entity.Property(x => x.Amount).HasPrecision(18, 2);
            entity.Property(x => x.Code).HasMaxLength(100);
            entity.Property(x => x.AccountNumber).HasMaxLength(100);
            entity.Property(x => x.Content).HasMaxLength(4000);
            entity.Property(x => x.Outcome).HasMaxLength(60);
            entity.Property(x => x.ResolutionNote).HasMaxLength(2000);
            entity.HasOne<Property>().WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<Pay2SPaymentIntent>().WithMany().HasForeignKey(x => x.IntentId).OnDelete(DeleteBehavior.Restrict);
        });
        modelBuilder.Entity<Pay2SPaymentIntent>(entity =>
        {
            entity.HasIndex(x => x.OrderId).IsUnique();
            entity.HasIndex(x => x.RequestId).IsUnique();
            entity.HasIndex(x => x.BookingId).IsUnique().HasFilter("\"status\" = 'Pending'");
            entity.HasIndex(x => new { x.Status, x.ReleaseAtUtc });
            entity.HasIndex(x => new { x.Provider, x.TransactionId }).IsUnique().HasFilter("\"transaction_id\" IS NOT NULL");
            entity.Property(x => x.Provider).HasConversion<string>().HasMaxLength(30).HasDefaultValue(PaymentMethod.Pay2S);
            entity.Property(x => x.SePayBankAccount).HasMaxLength(100);
            entity.Property(x => x.SePaySubAccount).HasMaxLength(100);
            entity.Property(x => x.SePayQrUrl).HasMaxLength(2048);
            entity.Property(x => x.OrderId).HasMaxLength(100).IsRequired();
            entity.Property(x => x.RequestId).HasMaxLength(100).IsRequired();
            entity.Property(x => x.OrderInfo).HasMaxLength(32).IsRequired();
            entity.Property(x => x.SiteSlug).HasMaxLength(100);
            entity.Property(x => x.Amount).HasPrecision(18, 2);
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.PayUrl).HasMaxLength(2048);
            entity.Property(x => x.PayType).HasMaxLength(100);
            entity.Property(x => x.ProviderMessage).HasMaxLength(1000);
            entity.Property(x => x.LastCallbackErrorCode).HasMaxLength(100);
            entity.Property(x => x.LatePaymentResolution).HasMaxLength(40);
            entity.Property(x => x.LatePaymentResolutionNote).HasMaxLength(2000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.Payment).WithMany().HasForeignKey(x => x.PaymentId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<Expense>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.RequestKey }).IsUnique();
            entity.Property(x => x.RequestHash).HasMaxLength(64);
            entity.HasOne(x => x.Room).WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Restrict);
            entity.HasIndex(x => new { x.PropertyId, x.OccurredAtUtc });
            entity.Property(x => x.Category).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(500).IsRequired();
            entity.Property(x => x.Amount).HasPrecision(18, 2);
            entity.Property(x => x.Method).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.Vendor).HasMaxLength(200);
            entity.Property(x => x.Reference).HasMaxLength(200);
            entity.Property(x => x.Note).HasMaxLength(2000);
            entity.Property(x => x.VoidReason).HasMaxLength(1000);
            entity.Property(x => x.SourceType).HasMaxLength(30);
            entity.HasIndex(x => new { x.SourceType, x.SourceId });
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<AuditLog>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.EntityType, x.EntityId, x.CreatedAtUtc });
            entity.Property(x => x.EntityType).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Action).HasMaxLength(50).IsRequired();
            entity.Property(x => x.BeforeJson).HasColumnType("jsonb");
            entity.Property(x => x.AfterJson).HasColumnType("jsonb");
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<UserPropertyAccess>(entity =>
        {
            entity.HasKey(x => new { x.UserId, x.PropertyId });
            entity.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<PropertySiteSettings>(entity =>
        {
            entity.Property(x => x.GalleryLayout).HasMaxLength(30).HasDefaultValue("mosaic").IsRequired();
        });

        modelBuilder.Entity<PropertyGalleryItem>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.SortOrder });
            entity.Property(x => x.ImageUrl).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.AltText).HasMaxLength(300).IsRequired();
            entity.Property(x => x.Caption).HasMaxLength(500);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<BlogPost>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.Slug }).IsUnique();
            entity.HasIndex(x => new { x.PropertyId, x.IsPublished, x.PublishedAtUtc });
            entity.Property(x => x.Slug).HasMaxLength(180).IsRequired();
            entity.Property(x => x.Title).HasMaxLength(240).IsRequired();
            entity.Property(x => x.Excerpt).HasMaxLength(800).IsRequired();
            entity.Property(x => x.CoverImageUrl).HasMaxLength(1000);
            entity.Property(x => x.BodyHtml).HasColumnType("text").IsRequired();
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<GlobalEditorialShowcase>(entity =>
        {
            entity.Property(x => x.GalleryMode).HasMaxLength(30).IsRequired();
            entity.Property(x => x.GalleryPropertyIdsJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.GalleryItemIdsJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.GalleryTitle).HasMaxLength(240).IsRequired();
            entity.Property(x => x.GalleryLayout).HasMaxLength(30).HasDefaultValue("mosaic").IsRequired();
            entity.Property(x => x.BlogMode).HasMaxLength(30).IsRequired();
            entity.Property(x => x.BlogPropertyIdsJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.BlogPostIdsJson).HasColumnType("jsonb").IsRequired();
            entity.Property(x => x.BlogTitle).HasMaxLength(240).IsRequired();
        });

        modelBuilder.Entity<PropertyNotification>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.CreatedAtUtc });
            entity.HasIndex(x => new { x.PropertyId, x.Type, x.BookingId }).IsUnique().HasFilter("\"booking_id\" IS NOT NULL");
            entity.Property(x => x.Type).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Title).HasMaxLength(240).IsRequired();
            entity.Property(x => x.Message).HasMaxLength(1200).IsRequired();
            entity.Property(x => x.ActionUrl).HasMaxLength(1000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<PropertyNotificationRead>(entity =>
        {
            entity.HasKey(x => new { x.NotificationId, x.UserId });
            entity.HasIndex(x => new { x.UserId, x.ReadAtUtc });
            entity.HasOne(x => x.Notification).WithMany(x => x.Reads).HasForeignKey(x => x.NotificationId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<PropertyNotificationSettings>(entity =>
        {
            entity.Property(x => x.TelegramEventTypes).HasMaxLength(1000);
            entity.Property(x => x.ManagerCancellationEmailEnabled).HasDefaultValue(true);
            entity.HasIndex(x => x.PropertyId).IsUnique();
            entity.Property(x => x.EmailRecipients).HasMaxLength(2000);
            entity.Property(x => x.SmtpHost).HasMaxLength(300);
            entity.Property(x => x.SmtpUsername).HasMaxLength(300);
            entity.Property(x => x.SmtpFromEmail).HasMaxLength(320);
            entity.Property(x => x.SmtpFromName).HasMaxLength(240);
            entity.Property(x => x.InternalBookingEmailSubjectTemplate).HasMaxLength(300);
            entity.Property(x => x.InternalBookingEmailBodyTemplate).HasColumnType("text");
            entity.Property(x => x.GuestCheckInEmailSubjectTemplate).HasMaxLength(300);
            entity.Property(x => x.GuestCheckInEmailBodyTemplate).HasColumnType("text");
            entity.Property(x => x.GuestCancellationEmailSubjectTemplate).HasMaxLength(300);
            entity.Property(x => x.GuestCancellationEmailBodyTemplate).HasColumnType("text");
            entity.Property(x => x.VoucherEmailSubjectTemplate).HasMaxLength(300);
            entity.Property(x => x.VoucherEmailBodyTemplate).HasColumnType("text");
            entity.Property(x => x.TelegramChatIds).HasMaxLength(2000);
            entity.Property(x => x.LastEmailError).HasMaxLength(2000);
            entity.Property(x => x.LastTelegramError).HasMaxLength(2000);
            entity.HasOne(x => x.Property).WithOne().HasForeignKey<PropertyNotificationSettings>(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<NotificationTelegramOutbox>(entity =>
        {
            entity.HasIndex(x => x.NotificationId).IsUnique();
            entity.HasIndex(x => new { x.SentAtUtc, x.NextAttemptAtUtc });
            entity.Property(x => x.ChatIds).HasMaxLength(2000).IsRequired();
            entity.Property(x => x.MessageText).HasMaxLength(4096).IsRequired();
            entity.Property(x => x.LastError).HasMaxLength(2000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Notification).WithMany().HasForeignKey(x => x.NotificationId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<BookingGuestGuideEmail>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.BookingId, x.CreatedAtUtc });
            entity.HasIndex(x => new { x.SentAtUtc, x.NextAttemptAtUtc });
            entity.Property(x => x.RecipientEmail).HasMaxLength(320).IsRequired();
            entity.Property(x => x.Trigger).HasMaxLength(40).IsRequired();
            entity.Property(x => x.TemplateKey).HasMaxLength(40).IsRequired();
            entity.Property(x => x.Subject).HasMaxLength(300).IsRequired();
            entity.Property(x => x.BodyText).HasColumnType("text").IsRequired();
            entity.Property(x => x.BodyHtml).HasColumnType("text");
            entity.Property(x => x.LastError).HasMaxLength(2000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<NotificationEmailOutbox>(entity =>
        {
            entity.HasIndex(x => x.NotificationId).IsUnique();
            entity.HasIndex(x => new { x.SentAtUtc, x.NextAttemptAtUtc });
            entity.Property(x => x.ToRecipients).HasMaxLength(2000).IsRequired();
            entity.Property(x => x.Subject).HasMaxLength(300).IsRequired();
            entity.Property(x => x.BodyText).HasColumnType("text").IsRequired();
            entity.Property(x => x.BodyHtml).HasColumnType("text");
            entity.Property(x => x.LastError).HasMaxLength(2000);
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Notification).WithMany().HasForeignKey(x => x.NotificationId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<MediaAsset>(entity =>
        {
            entity.HasIndex(x => new { x.PropertyId, x.CreatedAtUtc });
            entity.HasIndex(x => new { x.PropertyId, x.Sha256 });
            entity.HasIndex(x => x.StorageKey).IsUnique();
            entity.Property(x => x.Kind).HasMaxLength(40).IsRequired();
            entity.Property(x => x.Url).HasMaxLength(1200).IsRequired();
            entity.Property(x => x.StorageKey).HasMaxLength(600).IsRequired();
            entity.Property(x => x.OriginalFileName).HasMaxLength(300).IsRequired();
            entity.Property(x => x.ContentType).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Sha256).HasMaxLength(64).IsRequired();
            entity.Property(x => x.AltText).HasMaxLength(300).IsRequired();
            entity.Property(x => x.Title).HasMaxLength(300).IsRequired();
            entity.HasOne(x => x.Property).WithMany().HasForeignKey(x => x.PropertyId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<ApplicationUser>(entity => entity.Property(x => x.DisplayName).HasMaxLength(200));
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(AppDbContext).Assembly);
        modelBuilder.ApplySnakeCaseNames();
    }

    public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        foreach (var entry in ChangeTracker.Entries<EntityBase>())
        {
            if (entry.State == EntityState.Added)
            {
                entry.Entity.CreatedAtUtc = now;
                entry.Entity.UpdatedAtUtc = now;
            }
            else if (entry.State == EntityState.Modified)
            {
                entry.Entity.UpdatedAtUtc = now;
            }
        }
        return base.SaveChangesAsync(cancellationToken);
    }
}
