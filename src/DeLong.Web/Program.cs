using DeLong.Web.Features.DataQuality;
using DeLong.Web.Features.Messenger;
using System.Net;
using System.Threading.RateLimiting;
using DeLong.Web.Common.Auditing;
using DeLong.Web.Common.Caching;
using DeLong.Web.Common.Operations;
using DeLong.Web.Common.Security;
using DeLong.Web.Data;
using DeLong.Web.Data.Seed;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Customers;
using DeLong.Web.Features.Expenses;
using DeLong.Web.Features.Payroll;
using DeLong.Web.Features.Finance;
using DeLong.Web.Features.Inventory;
using DeLong.Web.Features.Cancellations;
using DeLong.Web.Features.Cash;
using DeLong.Web.Features.Housekeeping;
using DeLong.Web.Features.Imports;
using DeLong.Web.Features.Payments;
using DeLong.Web.Features.Properties;
using DeLong.Web.Features.PublicBooking;
using DeLong.Web.Features.Notifications;
using DeLong.Web.Features.PublicRooms;
using DeLong.Web.Features.Reports;
using DeLong.Web.Features.Rooms;
using DeLong.Web.Features.Site;
using DeLong.Web.Features.Staff;
using DeLong.Web.Features.CustomerAccounts;
using DeLong.Web.Features.Vouchers;
using DeLong.Web.Features.Pricing;
using DeLong.Web.Features.AdminAi;
using DeLong.Web.Features.PublicAi;
using DeLong.Web.Features.Setup;
using DeLong.Web.Identity;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using ZiggyCreatures.Caching.Fusion;

var builder = WebApplication.CreateBuilder(args);
var roomConditionMaxRequestBytes = Math.Clamp(
    builder.Configuration.GetValue<long?>("RoomConditionUploads:MaxRequestBytes") ?? 1024L * 1024 * 1024,
    10L * 1024 * 1024,
    2L * 1024 * 1024 * 1024);
// Most requests are small; admin photo uploads accept up to ImageUploadPolicy.MaxSourceBytes (60 MB).
// Only room condition reports (videos) get the large limit, on that endpoint alone, so anonymous
// endpoints cannot be fed gigabyte bodies.
const long DefaultMaxRequestBytes = 64L * 1024 * 1024;
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = DefaultMaxRequestBytes);
builder.Services.AddSingleton(new RoomConditionUploadLimit(roomConditionMaxRequestBytes));

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException("Connection string 'DefaultConnection' is not configured. Use .NET User Secrets in development.");
}

var storagePaths = StoragePaths.Resolve(builder.Configuration, builder.Environment);
storagePaths.EnsureDirectories();
var productionWarnings = ProductionStartupGuard.Validate(builder.Configuration, builder.Environment, storagePaths);

if (!builder.Environment.IsDevelopment())
{
    builder.Logging.ClearProviders();
    builder.Logging.AddJsonConsole(options =>
    {
        options.TimestampFormat = "yyyy-MM-dd'T'HH:mm:ss.fff'Z'";
        options.UseUtcTimestamp = true;
    });
}

builder.Services.AddSingleton(storagePaths);
builder.Services
    .AddDataProtection()
    .SetApplicationName("DeLongHomestay")
    .PersistKeysToFileSystem(new DirectoryInfo(storagePaths.DataProtectionRoot));

var publicCacheEnabled = builder.Configuration.GetValue<bool?>("Performance:PublicCacheEnabled")
    ?? !builder.Environment.IsDevelopment();
// Admin edits invalidate the public-content tag immediately, so the TTL only bounds how stale
// data can get if a write bypasses EF SaveChanges. A short TTL made most guest visits on this
// low-traffic site reload everything from the database (~2 s TTFB on the home page).
var publicCacheSeconds = Math.Clamp(builder.Configuration.GetValue<int?>("Performance:PublicCacheSeconds") ?? 900, 1, 3600);
var publicCacheWarmupSeconds = Math.Clamp(builder.Configuration.GetValue<int?>("Performance:PublicCacheWarmupSeconds") ?? 15, 0, 3600);
builder.Services.AddScoped<AiDataInvalidationInterceptor>();
if (publicCacheEnabled)
{
    builder.Services.AddScoped<PublicCacheInvalidationInterceptor>();
    builder.Services.AddFusionCache()
        .WithDefaultEntryOptions(new FusionCacheEntryOptions()
            .SetDuration(TimeSpan.FromSeconds(publicCacheSeconds))
            .SetFailSafe(true, TimeSpan.FromHours(2)));
    if (publicCacheWarmupSeconds > 0)
        builder.Services.AddHostedService(services => new PublicCacheWarmupWorker(
            services.GetRequiredService<IServiceScopeFactory>(),
            TimeSpan.FromSeconds(publicCacheWarmupSeconds),
            services.GetRequiredService<ILogger<PublicCacheWarmupWorker>>()));
    builder.Services.AddDbContext<AppDbContext>((services, options) =>
        options.UseNpgsql(connectionString)
            .AddInterceptors(services.GetRequiredService<PublicCacheInvalidationInterceptor>(), services.GetRequiredService<AiDataInvalidationInterceptor>()));
}
else
{
    builder.Services.AddDbContext<AppDbContext>((services, options) => options.UseNpgsql(connectionString)
        .AddInterceptors(services.GetRequiredService<AiDataInvalidationInterceptor>()));
}

builder.Services.AddHttpContextAccessor();
builder.Services.Configure<FormOptions>(options =>
{
    // Không giới hạn số lượng file nghiệp vụ; vẫn giữ trần tổng request để bảo vệ máy chủ.
    options.MultipartBodyLengthLimit = roomConditionMaxRequestBytes;
});
builder.Services.AddHealthChecks()
    .AddCheck<DatabaseHealthCheck>("database", tags: ["ready"])
    .AddCheck<StorageHealthCheck>("storage", tags: ["ready"]);

builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.ForwardLimit = 2;
    foreach (var configured in builder.Configuration.GetSection("ReverseProxy:KnownProxies").Get<string[]>() ?? [])
    {
        if (IPAddress.TryParse(configured, out var address)) options.KnownProxies.Add(address);
    }
});

builder.Services
    .AddIdentity<ApplicationUser, IdentityRole<Guid>>(options =>
    {
        options.User.RequireUniqueEmail = true;
        options.Password.RequiredLength = 8;
        options.Password.RequireDigit = false;
        options.Password.RequireLowercase = false;
        options.Password.RequireUppercase = false;
        options.Password.RequireNonAlphanumeric = false;
        options.Lockout.MaxFailedAccessAttempts = 5;
    })
    .AddEntityFrameworkStores<AppDbContext>()
    .AddClaimsPrincipalFactory<ApplicationClaimsPrincipalFactory>()
    .AddDefaultTokenProviders();

builder.Services.Configure<SecurityStampValidatorOptions>(options =>
{
    options.ValidationInterval = TimeSpan.FromMinutes(1);
});

builder.Services.ConfigureApplicationCookie(options =>
{
    options.LoginPath = "/Account/Login";
    options.AccessDeniedPath = "/Account/AccessDenied";
    options.Cookie.Name = "delong.auth";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Lax;
    options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
        ? CookieSecurePolicy.SameAsRequest
        : CookieSecurePolicy.Always;
    options.SlidingExpiration = true;
    options.Events.OnRedirectToLogin = context =>
    {
        if (context.Request.Path.StartsWithSegments("/api"))
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            return Task.CompletedTask;
        }

        context.Response.Redirect(context.RedirectUri);
        return Task.CompletedTask;
    };
    options.Events.OnRedirectToAccessDenied = context =>
    {
        if (context.Request.Path.StartsWithSegments("/api"))
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return Task.CompletedTask;
        }

        context.Response.Redirect(context.RedirectUri);
        return Task.CompletedTask;
    };
});

builder.Services.AddAuthorization(options =>
{
    options.AddPolicy("AdminArea", policy => policy.RequireRole("Admin", "Manager", "Staff", "Housekeeping", "Media", "Viewer"));
    options.AddPolicy("ViewOperations", policy => policy.RequireRole("Admin", "Manager", "Staff", "Viewer"));
    options.AddPolicy("ViewRooms", policy => policy.RequireRole("Admin", "Manager", "Staff", "Media", "Viewer"));
    options.AddPolicy("ViewHousekeeping", policy => policy.RequireRole("Admin", "Manager", "Staff", "Housekeeping", "Viewer"));
    options.AddPolicy("ManageStaff", policy => policy.RequireRole("Admin"));
    options.AddPolicy("ManageAttendance", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ManagePayroll", policy => policy.RequireRole("Admin"));
    options.AddPolicy("ManageProperties", policy => policy.RequireRole("Admin"));
    options.AddPolicy("ManageSiteContent", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ManageSiteCode", policy => policy.RequireRole("Admin"));
    options.AddPolicy("ManageImports", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ManageRooms", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ManagePaymentSettings", policy => policy.RequireRole("Admin"));
    options.AddPolicy("ManageMediaContent", policy => policy.RequireRole("Admin", "Manager", "Media"));
    options.AddPolicy("ManageNotifications", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ManageDataQuality", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ViewCancellations", policy => policy.RequireRole("Admin", "Manager", "Staff", "Viewer"));
    options.AddPolicy("ManageBookings", policy => policy.RequireRole("Admin", "Manager", "Staff"));
    options.AddPolicy("ManagePayments", policy => policy.RequireRole("Admin", "Manager", "Staff"));
    options.AddPolicy("ManageHousekeeping", policy => policy.RequireRole("Admin", "Manager", "Staff", "Housekeeping"));
    options.AddPolicy("ViewFinance", policy => policy.RequireRole("Admin", "Manager", "Viewer"));
    options.AddPolicy("ViewInventory", policy => policy.RequireRole("Admin", "Manager", "Viewer"));
    options.AddPolicy("ManageInventory", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ManageFinance", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("ViewReports", policy => policy.RequireRole("Admin", "Manager", "Viewer"));
    options.AddPolicy("ViewVouchers", policy => policy.RequireRole("Admin", "Manager", "Staff"));
    options.AddPolicy("ManageVouchers", policy => policy.RequireRole("Admin", "Manager"));
    options.AddPolicy("UseAdminAi", policy => policy.RequireRole("Admin"));
    options.AddPolicy("UseStaffAi", policy => policy.RequireRole("Admin", "Manager", "Staff", "Housekeeping", "Viewer"));
});

builder.Services.AddRazorPages(options =>
{
    options.Conventions.AuthorizeFolder("/Admin", "AdminArea");
    options.Conventions.AuthorizePage("/Admin/Calendar", "ViewOperations");
    options.Conventions.AuthorizeFolder("/Admin/Bookings", "ViewOperations");
    options.Conventions.AuthorizeFolder("/Admin/Customers", "ViewOperations");
    options.Conventions.AuthorizeFolder("/Admin/Rooms", "ViewRooms");
    options.Conventions.AuthorizeFolder("/Admin/Pricing", "ViewOperations");
    options.Conventions.AuthorizePage("/Admin/Rooms/Content", "ManageMediaContent");
    options.Conventions.AuthorizeFolder("/Admin/Housekeeping", "ViewHousekeeping");
    options.Conventions.AuthorizeFolder("/Admin/Settings", "ManageRooms");
    options.Conventions.AuthorizeFolder("/Admin/Properties", "ManageProperties");
    options.Conventions.AuthorizeFolder("/Admin/Site", "AdminArea");
    options.Conventions.AuthorizeFolder("/Admin/Imports", "ManageImports");
    options.Conventions.AuthorizeFolder("/Admin/Finance", "ViewFinance");
    options.Conventions.AuthorizeFolder("/Admin/Cash", "ViewFinance");
    options.Conventions.AuthorizeFolder("/Admin/Inventory", "ViewInventory");
    options.Conventions.AuthorizeFolder("/Admin/Reports", "ViewReports");
    options.Conventions.AuthorizeFolder("/Admin/Vouchers", "ViewVouchers");
    options.Conventions.AuthorizeFolder("/Admin/Ai", "UseAdminAi");
    options.Conventions.AuthorizeFolder("/Admin/Staff", "ManageStaff");
    options.Conventions.AuthorizeFolder("/Admin/Payroll", "ManageAttendance");
    options.Conventions.AllowAnonymousToPage("/Account/Login");

    // Public multi-property routes. Legacy root routes remain available for DELONG.
    options.Conventions.AddPageRoute("/Index", "h/{siteSlug}");
    options.Conventions.AddPageRoute("/Rooms/Index", "h/{siteSlug}/rooms");
    options.Conventions.AddPageRoute("/Rooms/Details", "h/{siteSlug}/rooms/{code}");
    options.Conventions.AddPageRoute("/Booking/Index", "h/{siteSlug}/booking");
    options.Conventions.AddPageRoute("/Booking/Lookup", "h/{siteSlug}/booking/lookup");
    options.Conventions.AddPageRoute("/Booking/Success", "h/{siteSlug}/booking/success");
    options.Conventions.AddPageRoute("/Payment/Pay2SReturn", "payment/pay2s/return");
    options.Conventions.AddPageRoute("/Customer/Account", "h/{siteSlug}/customer/account");
    options.Conventions.AddPageRoute("/Customer/Account", "customer/login");
    options.Conventions.AddPageRoute("/Customer/Account", "h/{siteSlug}/customer/login");
    options.Conventions.AddPageRoute("/Blog/Index", "h/{siteSlug}/blog");
    options.Conventions.AddPageRoute("/Blog/Details", "h/{siteSlug}/blog/{slug}");
    options.Conventions.AddPageRoute("/CustomPage", "{slug}");
    options.Conventions.AddPageRoute("/CustomPage", "h/{siteSlug}/{slug}");
});
builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat([
        "application/json", "application/problem+json", "application/xml", "image/svg+xml"
    ]);
});

builder.Services.AddProblemDetails();
builder.Services.AddAntiforgery(options => options.HeaderName = "X-CSRF-TOKEN");
// Public limits stay generous during the beta. Every budget (requests per IP per 10 minutes)
// can be changed without a redeploy, e.g. RateLimiting__PublicBooking=20 in /etc/delong/delong.env.
int PublicLimit(string name, int fallback) =>
    Math.Clamp(builder.Configuration.GetValue<int?>($"RateLimiting:{name}") ?? fallback, 1, 100_000);
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, cancellationToken) =>
    {
        // Many rejections from one proxy/Cloudflare address means the real client IP is not
        // forwarded and all guests share one bucket (see docs/UBUNTU-VPS-DEPLOYMENT.md).
        context.HttpContext.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("RateLimit")
            .LogWarning("Rate limit rejected {Method} {Path} from {RemoteIp}",
                context.HttpContext.Request.Method,
                context.HttpContext.Request.Path.Value,
                context.HttpContext.Connection.RemoteIpAddress?.ToString());
        var retryAfter = context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var value)
            ? Math.Max(1, (int)Math.Ceiling(value.TotalSeconds))
            : 60;
        context.HttpContext.Response.Headers.RetryAfter = retryAfter.ToString(System.Globalization.CultureInfo.InvariantCulture);
        await context.HttpContext.Response.WriteAsJsonAsync(new
        {
            type = "https://delong.local/problems/rate-limit",
            title = "Bạn thao tác quá nhanh",
            status = StatusCodes.Status429TooManyRequests,
            detail = $"Vui lòng chờ khoảng {Math.Max(1, (int)Math.Ceiling(retryAfter / 60d))} phút rồi thử lại."
        }, cancellationToken);
    };
    options.AddPolicy("public-booking", new PublicBookingRateLimitPolicy(PublicLimit("PublicBooking", PublicBookingRateLimitPolicy.BookingPermitLimit)));
    options.AddPolicy("public-booking-identity", new PublicBookingRateLimitPolicy(PublicLimit("PublicBookingIdentity", PublicBookingRateLimitPolicy.IdentityPermitLimit)));
    options.AddPolicy("public-booking-completion", new PublicBookingRateLimitPolicy(PublicLimit("PublicBookingCompletion", PublicBookingRateLimitPolicy.CompletionPermitLimit)));
    options.AddPolicy("public-voucher", new PublicBookingRateLimitPolicy(PublicLimit("PublicVoucher", PublicBookingRateLimitPolicy.VoucherPermitLimit)));
    options.AddPolicy("public-lookup", new PublicBookingRateLimitPolicy(PublicLimit("PublicLookup", PublicBookingRateLimitPolicy.LookupPermitLimit)));
    options.AddPolicy("account-status", new PublicBookingRateLimitPolicy(PublicLimit("AccountStatus", PublicBookingRateLimitPolicy.AccountStatusPermitLimit)));
    options.AddPolicy("pay2s-status", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            $"{httpContext.Connection.RemoteIpAddress}:{httpContext.Request.RouteValues["orderId"]}",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 60,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
    options.AddPolicy("pay2s-ipn", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            $"{httpContext.Connection.RemoteIpAddress}:pay2s-ipn",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 120,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
    options.AddPolicy("messenger-webhook", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            $"{httpContext.Connection.RemoteIpAddress}:messenger-webhook",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 600,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
    options.AddPolicy("admin-ai", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            $"{httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value}:admin-ai",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 20,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
    options.AddPolicy("public-ai", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            $"{httpContext.Connection.RemoteIpAddress}:public-ai",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
                AutoReplenishment = true
            }));
    options.AddPolicy("account-login", new PublicBookingRateLimitPolicy(PublicLimit("AccountLogin", PublicBookingRateLimitPolicy.AccountLoginPermitLimit)));
});

builder.Services.AddScoped<ApiAntiforgeryFilter>();
builder.Services.AddSingleton<IdentityDocumentStorage>();
builder.Services.AddScoped<InitialSetupService>();
builder.Services.AddScoped<PropertyAccessService>();
builder.Services.AddScoped<PropertyAccessFilter>();
builder.Services.AddScoped<CurrentPropertyService>();
builder.Services.AddScoped<AuditService>();
builder.Services.AddScoped<PropertyAdminService>();
builder.Services.AddScoped<PublicPropertyResolver>();
builder.Services.AddScoped<SiteContentService>();
builder.Services.AddScoped<CustomPageStore>();
builder.Services.AddScoped<PropertyEditorialContentService>();
builder.Services.AddScoped<GlobalEditorialShowcaseService>();
builder.Services.AddScoped<MediaLibraryService>();
builder.Services.AddSingleton<ISiteAssetStorage, LocalSiteAssetStorage>();
builder.Services.AddScoped<RoomService>();
builder.Services.AddScoped<RoomBookingBlockService>();
builder.Services.AddScoped<DataQualityService>();
builder.Services.AddHostedService<DataQualityWorker>();
builder.Services.AddScoped<RoomRateService>();
builder.Services.AddScoped<PricingService>();
builder.Services.AddScoped<RoomContentService>();
builder.Services.AddSingleton<IRoomImageStorage, LocalRoomImageStorage>();
builder.Services.AddSingleton<IRoomConditionMediaStorage, LocalRoomConditionMediaStorage>();
builder.Services.AddScoped<CustomerService>();
builder.Services.AddScoped<BookingService>();
builder.Services.AddScoped<BookingLifecycleAutomationService>();
builder.Services.AddHostedService<BookingLifecycleAutomationWorker>();
builder.Services.AddScoped<BookingMoveService>();
builder.Services.AddScoped<ExcelBookingImportService>();
builder.Services.AddScoped<LegacyCalendarConversionService>();
builder.Services.AddScoped<PaymentService>();
builder.Services.AddSingleton<Pay2SCredentialProtector>();
builder.Services.AddScoped<Pay2SSettingsService>();
builder.Services.AddHttpClient<Pay2SClient>(client => client.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddScoped<Pay2SService>();
builder.Services.AddScoped<SePaySettingsService>();
builder.Services.AddHttpClient<SePayService>(client => client.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddHostedService<Pay2SExpiryWorker>();
builder.Services.AddHostedService<IdentityRetentionWorker>();
builder.Services.AddScoped<HousekeepingService>();
builder.Services.AddScoped<InventoryService>();
builder.Services.AddScoped<InventoryImportService>();
builder.Services.AddScoped<CashService>();
builder.Services.AddScoped<DeLong.Web.Features.Cancellations.CancellationService>();
builder.Services.AddScoped<ExpenseService>();
builder.Services.AddScoped<PayrollService>();
builder.Services.AddScoped<FinanceService>();
builder.Services.AddScoped<FinanceExcelExportService>();
builder.Services.AddScoped<ReportService>();
builder.Services.AddScoped<ReportExcelExportService>();
builder.Services.AddScoped<StaffAccountService>();
builder.Services.AddScoped<CustomerAccountSettingsService>();
builder.Services.AddScoped<CustomerAccountService>();
builder.Services.AddScoped<PublicBookingService>();
builder.Services.AddScoped<PublicBookingLookupService>();
builder.Services.AddScoped<PublicBookingEmailLookupService>();
builder.Services.AddScoped<PublicRoomContentService>();
builder.Services.AddScoped<PublicRequestInboxService>();
builder.Services.AddScoped<VoucherService>();
builder.Services.AddSingleton<AiCredentialProtector>();
builder.Services.AddScoped<AdminAiSettingsService>();
builder.Services.AddScoped<AdminAiService>();
builder.Services.AddScoped<AiBusinessReportService>();
builder.Services.AddScoped<AiResponseCacheService>();
builder.Services.AddScoped<AiAccessGateway>();
builder.Services.AddSingleton<AiToolRegistry>();
builder.Services.AddScoped<AiKnowledgeSnapshotService>();
builder.Services.AddScoped<PublicAiService>();
builder.Services.AddScoped<MessengerSettingsService>();
builder.Services.AddScoped<MessengerConversationService>();
builder.Services.AddHttpClient<IMessengerSender, MessengerSendClient>(client => client.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddSingleton<MessengerInbox>();
builder.Services.AddHostedService<MessengerWorker>();
builder.Services.AddScoped<PublicAiContentService>();
builder.Services.AddSingleton<PublicAiLookupRateGuard>();
builder.Services.AddScoped<StaffAiService>();
builder.Services.AddScoped<AiAttachmentService>();
builder.Services.AddHttpClient<AiProviderClient>(client => client.Timeout = TimeSpan.FromSeconds(60));
builder.Services.AddSingleton<NotificationRealtimeBroker>();
builder.Services.AddSingleton<SmtpCredentialProtector>();
builder.Services.AddSingleton<TelegramCredentialProtector>();
builder.Services.AddScoped<NotificationSettingsService>();
builder.Services.AddScoped<BookingNotificationService>();
builder.Services.AddScoped<BookingGuestGuideEmailService>();
builder.Services.AddSingleton<NotificationEmailSender>();
builder.Services.AddSingleton<TelegramNotificationSender>();
builder.Services.AddHostedService<NotificationEmailWorker>();

var app = builder.Build();
foreach (var warning in productionWarnings) app.Logger.LogWarning("Production startup warning: {Warning}", warning);
if (publicCacheEnabled)
    app.Logger.LogInformation("FusionCache public read cache enabled with {PublicCacheSeconds}s TTL.", publicCacheSeconds);
else if (app.Environment.IsDevelopment())
    app.Logger.LogInformation("FusionCache public read cache is disabled by default in Development; public reads query the database directly.");
else
    app.Logger.LogWarning("FusionCache public read cache is disabled; public reads will query the database directly.");
if (app.Environment.IsDevelopment())
{
    app.Logger.LogInformation("Development static asset caching is disabled; JS/CSS/media responses use no-store.");
    if (!storagePaths.DataRootExplicit)
    {
        app.Logger.LogWarning(
            "Development Storage:DataRoot is repo-local at {DataRoot}. Configure a stable absolute Storage:DataRoot with user secrets to keep auth/data-protection keys and private development data stable across checkouts.",
            storagePaths.DataRoot);
    }
}

app.UseForwardedHeaders();
app.Use(async (context, next) =>
{
    context.Response.OnStarting(() =>
    {
        var headers = context.Response.Headers;
        headers.TryAdd("X-Content-Type-Options", "nosniff");
        headers.TryAdd("X-Frame-Options", "SAMEORIGIN");
        headers.TryAdd("Referrer-Policy", "strict-origin-when-cross-origin");
        headers.TryAdd("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
        headers.TryAdd("Content-Security-Policy", SecurityHeaders.ContentSecurityPolicyFor(context.Request.Path));
        return Task.CompletedTask;
    });
    await next();
});
app.UseMiddleware<RequestLoggingMiddleware>();

if (!app.Environment.IsDevelopment())
{
    app.UseWhen(
        context => context.Request.Path.StartsWithSegments("/api"),
        branch => branch.UseExceptionHandler(errorApp => errorApp.Run(async context =>
        {
            var exception = context.Features.Get<IExceptionHandlerFeature>()?.Error;
            var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("ApiExceptionHandler");
            logger.LogError(exception, "Unhandled API error for {Method} {Path}; trace={TraceId}",
                context.Request.Method,
                context.Request.Path,
                context.TraceIdentifier);

            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            context.Response.ContentType = "application/problem+json";
            await context.Response.WriteAsJsonAsync(new ProblemDetails
            {
                Status = StatusCodes.Status500InternalServerError,
                Title = "Không thể xử lý yêu cầu",
                Detail = $"Máy chủ gặp lỗi khi xử lý dữ liệu. Mã truy vết: {context.TraceIdentifier}"
            });
        })));
    app.UseExceptionHandler("/Error");
    app.UseHsts();
}

app.UseHttpsRedirection();
app.UseResponseCompression();
app.UseWhen(
    context => !context.Request.Path.StartsWithSegments("/api") &&
               !context.Request.Path.StartsWithSegments("/health"),
    branch => branch.UseStatusCodePagesWithReExecute("/not-found"));
void PrepareStaticResponse(StaticFileResponseContext context) =>
    StaticAssetCachePolicy.Apply(context.Context, app.Environment.IsDevelopment());

app.UseStaticFiles(new StaticFileOptions { OnPrepareResponse = PrepareStaticResponse });

var defaultMediaRoot = Path.GetFullPath(Path.Combine(
    app.Environment.WebRootPath ?? Path.Combine(app.Environment.ContentRootPath, "wwwroot"),
    "uploads",
    "rooms"));
if (!string.Equals(defaultMediaRoot, storagePaths.MediaPublicRoot, StringComparison.OrdinalIgnoreCase))
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(storagePaths.MediaPublicRoot),
        RequestPath = storagePaths.MediaRequestPath,
        OnPrepareResponse = PrepareStaticResponse
    });
}

var defaultSiteRoot = Path.GetFullPath(Path.Combine(
    app.Environment.WebRootPath ?? Path.Combine(app.Environment.ContentRootPath, "wwwroot"),
    "uploads",
    "site"));
if (!string.Equals(defaultSiteRoot, storagePaths.SitePublicRoot, StringComparison.OrdinalIgnoreCase))
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(storagePaths.SitePublicRoot),
        RequestPath = storagePaths.SiteRequestPath,
        OnPrepareResponse = PrepareStaticResponse
    });
}

app.UseRouting();
// Route the first visit to setup only after the deployment has migrated the schema.
// Once an admin exists setup can never be required again, so stop querying the database
// on every homepage request after the first negative answer.
var initialSetupCompleted = false;
app.Use(async (context, next) =>
{
    if (!initialSetupCompleted &&
        (HttpMethods.IsGet(context.Request.Method) || HttpMethods.IsHead(context.Request.Method)) &&
        context.Request.Path == "/")
    {
        if (await context.RequestServices.GetRequiredService<InitialSetupService>().IsRequiredAsync(context.RequestAborted))
        {
            context.Response.Redirect("/setup");
            return;
        }
        initialSetupCompleted = true;
    }
    await next(context);
});
app.UseAuthentication();
app.UseMiddleware<ForcePasswordChangeMiddleware>();
app.UseMiddleware<RequireStaffTwoFactorMiddleware>();
app.UseAuthorization();
app.UseMiddleware<WorkingPropertyMiddleware>();
app.UseRateLimiter();
app.UseAntiforgery();

app.MapHealthChecks("/health/live", new HealthCheckOptions
{
    Predicate = _ => false,
    ResponseWriter = HealthResponseWriter.WriteAsync
}).AllowAnonymous();
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready"),
    ResponseWriter = HealthResponseWriter.WriteAsync
}).AllowAnonymous();

app.MapGet("/version", (HttpContext httpContext) =>
{
    httpContext.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate";
    var build = ApplicationBuildInfo.Current;
    return Results.Ok(new
    {
        build.Version,
        build.BuildId,
        build.Commit,
        build.StartedAtUtc
    });
}).AllowAnonymous();

app.MapGet("/api/antiforgery/token", (
    Microsoft.AspNetCore.Antiforgery.IAntiforgery antiforgery,
    HttpContext httpContext) =>
{
    var tokens = antiforgery.GetAndStoreTokens(httpContext);
    return Results.Ok(new { token = tokens.RequestToken });
}).AllowAnonymous();

app.MapRazorPages();
app.MapPropertyAdminEndpoints();
app.MapSiteContentEndpoints();
app.MapCustomPageEndpoints();
app.MapPublicShellDesignerEndpoints();
app.MapPropertyEditorialContentEndpoints();
app.MapMediaLibraryEndpoints();
app.MapPublicSeoEndpoints();
app.MapRoomEndpoints();
app.MapRoomBookingBlockEndpoints();
app.MapDataQualityEndpoints();
app.MapRoomRateEndpoints();
app.MapPricingEndpoints();
app.MapRoomContentEndpoints();
app.MapCustomerEndpoints();
app.MapBookingEndpoints();
app.MapImportEndpoints();
app.MapPaymentEndpoints();
app.MapPay2SEndpoints();
app.MapSePayEndpoints();
app.MapHousekeepingEndpoints();
app.MapInventoryEndpoints();
app.MapCashEndpoints();
app.MapCancellationEndpoints();
app.MapExpenseEndpoints();
app.MapPayrollEndpoints();
app.MapAuditEndpoints();
app.MapStaffAccountEndpoints();
app.MapCustomerAccountEndpoints();
app.MapPublicRoomMediaEndpoints();
app.MapPublicBookingEndpoints();
app.MapPublicBookingLookupEndpoints();
app.MapNotificationEndpoints();
app.MapVoucherEndpoints();
app.MapAdminAiEndpoints();
app.MapPublicAiEndpoints();
app.MapMessengerEndpoints();
app.MapStaffAiEndpoints();

if (app.Configuration.GetValue<bool>("Database:AutoMigrate") || app.Configuration.GetValue<bool>("Database:SeedOnStartup"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

    if (app.Configuration.GetValue<bool>("Database:AutoMigrate"))
    {
        await db.Database.MigrateAsync();
    }

    if (app.Configuration.GetValue<bool>("Database:SeedOnStartup"))
    {
        await DbSeeder.SeedAsync(scope.ServiceProvider, app.Configuration);
    }
}

app.Run();

public partial class Program;
