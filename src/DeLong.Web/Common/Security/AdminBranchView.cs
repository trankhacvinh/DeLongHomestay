namespace DeLong.Web.Common.Security;

/// <summary>
/// The "Tất cả chi nhánh" mode picked in the admin top bar. The choice is kept in a cookie so it follows the
/// user from page to page: "all" = pages that can combine branches show every branch the account may access;
/// "one" = they show the working branch only. With no cookie each page keeps its own default.
/// A <c>scope</c> query value on the page always wins over the cookie.
/// </summary>
public static class AdminBranchView
{
    public const string CookieName = "delong.branch-view";
    public const string All = "all";
    public const string One = "one";

    /// <summary>Key a page sets in ViewData: true when it shows every branch, false when it shows one.
    /// Pages that never set it work on one branch only.</summary>
    public const string ViewDataKey = "AdminBranchViewAll";

    /// <summary>Tells the admin layout whether the page shows every branch (true) or one (false).</summary>
    public static void Mark(Microsoft.AspNetCore.Mvc.RazorPages.PageModel page, bool showsAll)
    {
        if (page.PageContext?.ViewData is { } viewData) viewData[ViewDataKey] = showsAll;
    }

    public static string? Mode(HttpContext? http)
    {
        if (http is null || !http.Request.Cookies.TryGetValue(CookieName, out var value)) return null;
        return string.Equals(value, All, StringComparison.OrdinalIgnoreCase) ? All
            : string.Equals(value, One, StringComparison.OrdinalIgnoreCase) ? One
            : null;
    }

    public static bool IsAllMode(HttpContext? http) => Mode(http) == All;

    /// <summary>The scope a page should use: the explicit query value, else "all" in all-branch mode,
    /// else the working branch in one-branch mode, else null (the page's own default).</summary>
    public static string? EffectiveScope(HttpContext? http, string? requestedScope, Guid? workingPropertyId)
    {
        if (!string.IsNullOrWhiteSpace(requestedScope)) return requestedScope;
        return Mode(http) switch
        {
            All => All,
            One when workingPropertyId.HasValue => workingPropertyId.Value.ToString(),
            _ => null
        };
    }
}
