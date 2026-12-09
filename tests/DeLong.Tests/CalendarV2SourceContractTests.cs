using Xunit;

namespace DeLong.Tests;

public sealed class CalendarV2SourceContractTests
{
    [Fact]
    public void Default_and_today_ranges_include_yesterday_but_explicit_ranges_are_preserved()
    {
        foreach (var page in new[] { "CalendarV2" })
            Assert.Contains("var startDate = from ?? todayLocal.AddDays(-1);", ReadRepositoryFile($"src/DeLong.Web/Pages/Admin/{page}.cshtml.cs"));
        Assert.Contains("this.openCalendarRange(addDays(this.today, -1)", ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar.js"));
        Assert.Contains("setRange(today ? addDays(today, -1) : state.from", ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js"));
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Standalone_calendar_v2_resolves_property_without_private_vue_state()
    {
        var source = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js");

        Assert.Contains("root.dataset.calendarV2Page !== 'true'", source, StringComparison.Ordinal);
        Assert.Contains("resolvePropertyId", source, StringComparison.Ordinal);
        Assert.Contains("query.get('propertyId')", source, StringComparison.Ordinal);
        Assert.Contains("document.querySelector('[data-property-switcher]')?.value", source, StringComparison.Ordinal);
        Assert.Contains("a[href*=\"propertyId=\"]", source, StringComparison.Ordinal);
        Assert.Contains("initial.propertyId", source, StringComparison.Ordinal);
        Assert.Contains("bootVm?.propertyId", source, StringComparison.Ordinal);
        Assert.DoesNotContain("const propertyId = initial.propertyId;", source, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Standalone_calendar_v2_can_reload_rooms_from_admin_api()
    {
        var source = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js");

        Assert.Contains("async function ensureRooms()", source, StringComparison.Ordinal);
        Assert.Contains("`/api/admin/properties/${propertyId}/rooms/`", source, StringComparison.Ordinal);
        Assert.Contains("if (!rooms().length && !await ensureRooms()) return;", source, StringComparison.Ordinal);
        Assert.Contains("rooms-request-error", source, StringComparison.Ordinal);
        Assert.Contains("no-rooms", source, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Standalone_calendar_v2_never_fails_as_a_silent_blank_card()
    {
        var source = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js");

        Assert.Contains("panel.dataset.calendarV2Panel = 'true'", source, StringComparison.Ordinal);
        Assert.Contains("Đang tải lịch phòng", source, StringComparison.Ordinal);
        Assert.Contains("showError", source, StringComparison.Ordinal);
        Assert.Contains("missing-property", source, StringComparison.Ordinal);
        Assert.Contains("request-error", source, StringComparison.Ordinal);
        Assert.Contains("calendar-toolbar-card[hidden]", source, StringComparison.Ordinal);
        Assert.Contains("element.style.setProperty('display', 'none', 'important')", source, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Consecutive_slots_from_the_same_booking_are_joined_visually()
    {
        var source = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js");
        var styles = ReadRepositoryFile("src/DeLong.Web/wwwroot/css/admin-calendar-v2.css");

        Assert.Contains("function sameBookingAtBoundary", source, StringComparison.Ordinal);
        Assert.Contains("adjacent.bookingId !== range.bookingId", source, StringComparison.Ordinal);
        Assert.Contains("segment.classList.add('continues-left')", source, StringComparison.Ordinal);
        Assert.Contains("segment.classList.add('continues-right')", source, StringComparison.Ordinal);
        Assert.Contains("renderSlot(slot, day, previousSlot, nextSlot)", source, StringComparison.Ordinal);
        Assert.Contains(".calendar-v2-segment.occupied.continues-right::after", styles, StringComparison.Ordinal);
        Assert.Contains("--calendar-v2-cell-bridge:21px", styles, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Occupied_segments_show_admin_guest_identity()
    {
        var source = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js");
        var styles = ReadRepositoryFile("src/DeLong.Web/wwwroot/css/admin-calendar-v2.css");

        Assert.Contains("range?.customerName", source, StringComparison.Ordinal);
        Assert.Contains("range?.customerPhone", source, StringComparison.Ordinal);
        Assert.Contains("calendar-v2-booking-guest", source, StringComparison.Ordinal);
        // The first piece of a stay carries its real time and the guest (e.g. "11:00–14:00 · Thắng · 0939…").
        Assert.Contains("&& !continuesLeft) segment.appendChild(bookingLabel(range, guestText))", source, StringComparison.Ordinal);
        Assert.Contains("time.textContent = stayTimeText(range)", source, StringComparison.Ordinal);
        Assert.Contains("label.textContent = guestText", source, StringComparison.Ordinal);
        Assert.Contains(".calendar-v2-booking-guest", styles, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Both_calendar_editors_can_record_an_initial_payment()
    {
        var calendarV2 = ReadRepositoryFile("src/DeLong.Web/Pages/Admin/CalendarV2.cshtml");
        var script = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar.js");

        Assert.Contains("form.initialPaymentAmount", calendarV2, StringComparison.Ordinal);
        Assert.Contains("form.initialPaymentMethod", calendarV2, StringComparison.Ordinal);
        Assert.Contains("/bookings/${booking.id}/payments", script, StringComparison.Ordinal);
        Assert.Contains("initialPayment > this.paymentLimit", script, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Completed_bookings_remain_visible_and_preserve_occupancy()
    {
        var calendarV2Model = ReadRepositoryFile("src/DeLong.Web/Pages/Admin/CalendarV2.cshtml.cs");
        var calendarScript = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar.js");
        var calendarV2Script = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js");
        var availability = ReadRepositoryFile("src/DeLong.Web/Features/Operations/AvailabilityIntervalService.cs");

        // The old v1 calendar only redirects to CalendarV2 now.
        Assert.Contains("RedirectToPage(\"/Admin/CalendarV2\"", ReadRepositoryFile("src/DeLong.Web/Pages/Admin/Calendar.cshtml.cs"), StringComparison.Ordinal);
        Assert.Contains("or BookingStatus.Completed", calendarV2Model, StringComparison.Ordinal);
        Assert.Contains("[0, 1, 2, 3, 4]", calendarScript, StringComparison.Ordinal);
        Assert.Contains("completedBookingsForSlot", calendarV2Script, StringComparison.Ordinal);
        Assert.Contains("Number(booking.status) === 4", calendarV2Script, StringComparison.Ordinal);
        Assert.Contains("BookingRules.OccupyingStatuses", availability, StringComparison.Ordinal);
        Assert.Contains(DeLong.Web.Domain.Enums.BookingStatus.Completed, DeLong.Web.Features.Bookings.BookingRules.OccupyingStatuses);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Calendar_v2_has_quick_room_picker_and_multi_room_overview()
    {
        var page = ReadRepositoryFile("src/DeLong.Web/Pages/Admin/CalendarV2.cshtml");
        var script = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-v2.js");
        var overview = ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-overview.js");
        var endpoint = ReadRepositoryFile("src/DeLong.Web/Features/Operations/CalendarOverviewEndpoints.cs");

        Assert.True(page.IndexOf("admin-calendar-overview.js", StringComparison.Ordinal) < page.IndexOf("admin-calendar-v2.js\"", StringComparison.Ordinal));
        Assert.Contains("data-v2-room-search", script, StringComparison.Ordinal);
        Assert.Contains("url.searchParams.set('roomId', room.id)", script, StringComparison.Ordinal);
        Assert.Contains("event.key === 'ArrowLeft'", script, StringComparison.Ordinal);
        // Phones open on "Hôm nay" (one day × every room); wider screens on the single-room view.
        Assert.Contains("window.matchMedia('(max-width: 760px)')", script, StringComparison.Ordinal);
        Assert.Contains("return phoneQuery.matches ? 'today' : 'room';", script, StringComparison.Ordinal);
        Assert.True(page.IndexOf("admin-calendar-today.js", StringComparison.Ordinal) < page.IndexOf("admin-calendar-v2.js\"", StringComparison.Ordinal));
        Assert.Contains("/api/admin/calendar/overview", ReadRepositoryFile("src/DeLong.Web/wwwroot/js/pages/admin-calendar-today.js"), StringComparison.Ordinal);
        Assert.Contains("/api/admin/calendar/overview", overview, StringComparison.Ordinal);
        Assert.Contains("touch-action", ReadRepositoryFile("src/DeLong.Web/wwwroot/css/admin-calendar-overview.css"), StringComparison.Ordinal);
        Assert.Contains("GetAccessibleAsync", endpoint, StringComparison.Ordinal);
        Assert.Contains("CustomerPhone = \"\"", endpoint, StringComparison.Ordinal);
        Assert.Contains(".RequireAuthorization(\"ViewOperations\")", endpoint, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Category", "Unit")]
    public void Sidebar_puts_finance_before_management_and_data_quality_last_under_system()
    {
        var layout = ReadRepositoryFile("src/DeLong.Web/Pages/Shared/_AdminLayout.cshtml");
        var finance = layout.IndexOf("(\"Tài chính\"", StringComparison.Ordinal);
        var management = layout.IndexOf("(\"Quản lý\"", StringComparison.Ordinal);
        var website = layout.IndexOf("(\"Website\"", StringComparison.Ordinal);
        var system = layout.IndexOf("(\"Hệ thống\"", StringComparison.Ordinal);
        var dataQuality = layout.IndexOf("new(\"Kiểm tra dữ liệu\"", StringComparison.Ordinal);

        Assert.True(finance > 0 && finance < management);
        Assert.True(website < system && system < dataQuality);
        Assert.Equal(-1, layout.IndexOf("new(\"", dataQuality + 1, StringComparison.Ordinal));
    }

    private static string ReadRepositoryFile(string relativePath)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "DeLongHomestay.sln")))
            directory = directory.Parent;

        if (directory is null)
            throw new InvalidOperationException("Could not locate repository root from the test output directory.");

        return File.ReadAllText(Path.Combine(directory.FullName, relativePath));
    }
}
