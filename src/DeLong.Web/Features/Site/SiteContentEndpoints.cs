using DeLong.Web.Common.Security;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Features.PublicRooms;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.Site;

public static class SiteContentEndpoints
{
    public static IEndpointRouteBuilder MapSiteContentEndpoints(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/admin/properties/{propertyId:guid}/site")
            .RequireAuthorization("ManageSiteContent")
            .AddEndpointFilter<PropertyAccessFilter>();

        admin.MapGet("/", async (Guid propertyId, SiteContentService service, CancellationToken ct) =>
        {
            var result = await service.GetAdminAsync(propertyId, ct);
            return result is null
                ? Results.NotFound()
                : Results.Ok(new
                {
                    settings = result.Settings,
                    sections = result.Sections.Where(x =>
                        x.Type != EditorialPlacementStore.MetadataSectionType &&
                        x.Type != PublicShellSettingsStore.MetadataSectionType &&
                        x.Type != PublicShellDesignerStore.MetadataSectionType &&
                        x.Type != CustomPageStore.MetadataSectionType)
                });
        });

        admin.MapPut("/settings", async (
            Guid propertyId,
            SaveSiteSettingsRequest request,
            HttpContext http,
            SiteContentService service,
            CancellationToken ct) =>
        {
            var (settings, error) = await service.SaveSettingsAsync(propertyId, request, http.User.IsInRole("Admin"), ct);
            return error is null ? Results.Ok(settings) : ToProblem(error);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        admin.MapGet("/shell", async (
            Guid propertyId,
            AppDbContext db,
            SiteContentService service,
            CancellationToken ct) =>
        {
            if (await service.GetAdminAsync(propertyId, ct) is null) return Results.NotFound();
            return Results.Ok(await PublicShellSettingsStore.ReadAsync(db, propertyId, ct));
        });

        admin.MapPut("/shell", async (
            Guid propertyId,
            SavePublicShellSettingsRequest request,
            AppDbContext db,
            SiteContentService service,
            CancellationToken ct) =>
        {
            if (await service.GetAdminAsync(propertyId, ct) is null) return Results.NotFound();
            var (settings, error) = await PublicShellSettingsStore.SaveAsync(db, propertyId, request, ct);
            return error is null
                ? Results.Ok(settings)
                : Results.ValidationProblem(new Dictionary<string, string[]> { ["shell"] = [error] });
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        admin.MapPost("/assets/{kind}", async (
            Guid propertyId,
            string kind,
            IFormFile file,
            AppDbContext db,
            ISiteAssetStorage storage,
            CancellationToken ct) =>
        {
            var code = await db.Properties.AsNoTracking().Where(x => x.Id == propertyId).Select(x => x.Code).SingleOrDefaultAsync(ct);
            if (string.IsNullOrWhiteSpace(code)) return Results.NotFound();
            var (asset, error) = await storage.SaveAsync(code, kind, file, ct);
            return error is null ? Results.Ok(asset) : Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = [error] });
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        admin.MapPost("/sections", async (
            Guid propertyId,
            SaveHomeSectionRequest request,
            SiteContentService service,
            CancellationToken ct) =>
        {
            var (section, error) = await service.CreateSectionAsync(propertyId, request, ct);
            return error is null ? Results.Ok(section) : ToProblem(error);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        admin.MapPut("/sections/{sectionId:guid}", async (
            Guid propertyId,
            Guid sectionId,
            SaveHomeSectionRequest request,
            SiteContentService service,
            CancellationToken ct) =>
        {
            var (section, error) = await service.UpdateSectionAsync(propertyId, sectionId, request, ct);
            return error is null ? Results.Ok(section) : ToProblem(error);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        admin.MapDelete("/sections/{sectionId:guid}", async (
            Guid propertyId,
            Guid sectionId,
            SiteContentService service,
            CancellationToken ct) =>
        {
            var error = await service.DeleteSectionAsync(propertyId, sectionId, ct);
            return error is null ? Results.NoContent() : ToProblem(error);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        admin.MapPut("/sections/reorder", async (
            Guid propertyId,
            ReorderHomeSectionsRequest request,
            AppDbContext db,
            CancellationToken ct) =>
        {
            var sections = await db.Set<HomeSection>()
                .Where(x => x.PropertyId == propertyId &&
                    x.Type != EditorialPlacementStore.MetadataSectionType &&
                    x.Type != PublicShellSettingsStore.MetadataSectionType &&
                    x.Type != PublicShellDesignerStore.MetadataSectionType &&
                    x.Type != CustomPageStore.MetadataSectionType)
                .ToListAsync(ct);
            if (request.Ids.Count != sections.Count || request.Ids.Distinct().Count() != request.Ids.Count || sections.Any(x => !request.Ids.Contains(x.Id)))
                return ToProblem(new SiteContentError("validation", "Danh sách sắp xếp không khớp các khối hiện tại."));

            var order = request.Ids.Select((id, index) => new { id, index }).ToDictionary(x => x.id, x => x.index);
            foreach (var section in sections) section.SortOrder = order[section.Id];
            await db.SaveChangesAsync(ct);
            return Results.NoContent();
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        var global = app.MapGroup("/api/admin/site/global")
            .RequireAuthorization("ManageProperties");

        global.MapGet("/", async (SiteContentService service, CancellationToken ct) =>
        {
            var result = await service.GetGlobalAdminAsync(ct);
            return Results.Ok(new
            {
                sections = result.Sections.Where(x =>
                    x.Type != PublicThemeStore.MetadataSectionType &&
                    x.Type != GlobalSiteBrandingStore.MetadataSectionType &&
                    x.Type != EditorialPlacementStore.MetadataSectionType &&
                    x.Type != PublicShellSettingsStore.MetadataSectionType &&
                    x.Type != PublicShellDesignerStore.MetadataSectionType &&
                    x.Type != CustomPageStore.MetadataSectionType)
            });
        });

        global.MapGet("/branding", async (
            AppDbContext db,
            SiteContentService service,
            PublicPropertyResolver resolver,
            CancellationToken ct) =>
        {
            var properties = await resolver.GetActiveAsync(ct);
            return Results.Ok(await GlobalSiteBrandingStore.ResolveAsync(db, service, properties, ct));
        });

        global.MapPut("/branding", async (
            SaveGlobalSiteBrandingRequest request,
            AppDbContext db,
            SiteContentService service,
            PublicPropertyResolver resolver,
            CancellationToken ct) =>
        {
            await service.GetGlobalAdminAsync(ct);
            var (success, error) = await GlobalSiteBrandingStore.SaveAsync(db, request, ct);
            if (!success)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["branding"] = [error ?? "Cấu hình thương hiệu không hợp lệ."] });

            var properties = await resolver.GetActiveAsync(ct);
            return Results.Ok(await GlobalSiteBrandingStore.ResolveAsync(db, siteContentService: service, properties, ct));
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapGet("/theme", async (AppDbContext db, CancellationToken ct) =>
            Results.Ok(await PublicThemeStore.ReadAsync(db, ct)));

        global.MapPut("/theme", async (
            SavePublicThemeRequest request,
            AppDbContext db,
            CancellationToken ct) =>
        {
            if (request.Mode is not (null or PublicThemeStore.StandardMode or PublicThemeStore.CustomMode))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["mode"] = ["Chế độ giao diện không hợp lệ."] });
            if ((request.ThemeKey is not null && !Themes.ThemeCatalog.Exists(request.ThemeKey)) ||
                (request.EditTheme is not null && !Themes.ThemeCatalog.Exists(request.EditTheme)))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["themeKey"] = ["Theme không tồn tại."] });
            if (request.Layout is { Count: > 50 })
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["layout"] = ["Danh sách khối quá dài."] });
            return Results.Ok(await PublicThemeStore.SaveAsync(db, request, ct));
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        // Website-wide footer HTML (e.g. the Bộ Công Thương badge). Sanitised: images and links stay, scripts are removed.
        global.MapGet("/footer-html", async (AppDbContext db, CancellationToken ct) =>
            Results.Ok(new { html = await PublicThemeStore.ReadFooterHtmlAsync(db, ct) }));

        global.MapPut("/footer-html", async (
            SavePublicFooterHtmlRequest request,
            AppDbContext db,
            CancellationToken ct) =>
        {
            if ((request.Html?.Length ?? 0) > PublicThemeStore.MaxFooterHtmlLength)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["html"] = ["HTML chân trang tối đa 20.000 ký tự."] });
            return Results.Ok(new { html = await PublicThemeStore.SaveFooterHtmlAsync(db, request, ct) });
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        // Website-wide CSS/JS runs on every public page, so only Admin may read or change it (same rule as property custom JS).
        global.MapGet("/custom-code", async (AppDbContext db, CancellationToken ct) =>
            Results.Ok(await PublicThemeStore.ReadCustomCodeAsync(db, ct)))
            .RequireAuthorization("ManageSiteCode");

        global.MapPut("/custom-code", async (
            SavePublicCustomCodeRequest request,
            AppDbContext db,
            CancellationToken ct) =>
        {
            if ((request.Css?.Length ?? 0) > PublicThemeStore.MaxCustomCssLength)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["css"] = ["CSS tối đa 100.000 ký tự."] });
            if ((request.Js?.Length ?? 0) > PublicThemeStore.MaxCustomJsLength)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["js"] = ["JavaScript tối đa 100.000 ký tự."] });
            return Results.Ok(await PublicThemeStore.SaveCustomCodeAsync(db, request, ct));
        })
            .RequireAuthorization("ManageSiteCode")
            .AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapPost("/reset-standard", async (SiteContentService service, AppDbContext db, CancellationToken ct) =>
        {
            var archived = await service.ResetGlobalHomeToStandardAsync(ct);
            return Results.Ok(new { archived, theme = await PublicThemeStore.ReadAsync(db, ct) });
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapGet("/shell", async (
            AppDbContext db,
            SiteContentService service,
            CancellationToken ct) =>
        {
            await service.GetGlobalAdminAsync(ct);
            return Results.Ok(await PublicShellSettingsStore.ReadAsync(db, null, ct));
        });

        global.MapPut("/shell", async (
            SavePublicShellSettingsRequest request,
            AppDbContext db,
            SiteContentService service,
            CancellationToken ct) =>
        {
            await service.GetGlobalAdminAsync(ct);
            var (settings, error) = await PublicShellSettingsStore.SaveAsync(db, null, request, ct);
            return error is null
                ? Results.Ok(settings)
                : Results.ValidationProblem(new Dictionary<string, string[]> { ["shell"] = [error] });
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapPost("/assets/{kind}", async (
            string kind,
            IFormFile file,
            ISiteAssetStorage storage,
            CancellationToken ct) =>
        {
            var (asset, error) = await storage.SaveAsync("global", kind, file, ct);
            return error is null ? Results.Ok(asset) : Results.ValidationProblem(new Dictionary<string, string[]> { ["file"] = [error] });
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapPost("/sections", async (
            SaveHomeSectionRequest request,
            SiteContentService service,
            CancellationToken ct) =>
        {
            var (section, error) = await service.CreateGlobalSectionAsync(request, ct);
            return error is null ? Results.Ok(section) : ToProblem(error);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapPut("/sections/{sectionId:guid}", async (
            Guid sectionId,
            SaveHomeSectionRequest request,
            SiteContentService service,
            CancellationToken ct) =>
        {
            var (section, error) = await service.UpdateGlobalSectionAsync(sectionId, request, ct);
            return error is null ? Results.Ok(section) : ToProblem(error);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapDelete("/sections/{sectionId:guid}", async (
            Guid sectionId,
            SiteContentService service,
            CancellationToken ct) =>
        {
            var error = await service.DeleteGlobalSectionAsync(sectionId, ct);
            return error is null ? Results.NoContent() : ToProblem(error);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        global.MapPut("/sections/reorder", async (
            ReorderHomeSectionsRequest request,
            AppDbContext db,
            CancellationToken ct) =>
        {
            var sections = await db.Set<HomeSection>()
                .Where(x => x.PropertyId == null &&
                    x.Type != GlobalSiteBrandingStore.MetadataSectionType &&
                    x.Type != EditorialPlacementStore.MetadataSectionType &&
                    x.Type != PublicShellSettingsStore.MetadataSectionType &&
                    x.Type != PublicShellDesignerStore.MetadataSectionType &&
                    x.Type != CustomPageStore.MetadataSectionType)
                .ToListAsync(ct);
            if (request.Ids.Count != sections.Count || request.Ids.Distinct().Count() != request.Ids.Count || sections.Any(x => !request.Ids.Contains(x.Id)))
                return ToProblem(new SiteContentError("validation", "Danh sách sắp xếp không khớp các khối trang chủ chung hiện tại."));

            var order = request.Ids.Select((id, index) => new { id, index }).ToDictionary(x => x.id, x => x.index);
            foreach (var section in sections) section.SortOrder = order[section.Id];
            await db.SaveChangesAsync(ct);
            return Results.NoContent();
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        app.MapGet("/api/admin/site/visual-context", async (
            string? siteSlug,
            string? pageSlug,
            HttpContext http,
            PublicPropertyResolver resolver,
            CurrentPropertyService currentPropertyService,
            PublicRoomContentService publicRoomContentService,
            CustomPageStore customPageStore,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(siteSlug))
            {
                if (!http.User.IsInRole("Admin")) return (IResult)Results.Forbid();
                var catalog = await publicRoomContentService.GetGlobalCatalogAsync(ct);
                CustomPageDto? customPage = null;
                if (!string.IsNullOrWhiteSpace(pageSlug))
                {
                    customPage = await customPageStore.GetBySlugAsync(null, pageSlug, false, ct);
                    if (customPage is null) return (IResult)Results.NotFound();
                }
                return (IResult)Results.Ok(new
                {
                    canEdit = true,
                    scope = "global",
                    propertyId = (Guid?)null,
                    propertyName = customPage?.Title ?? "Trang chủ chung",
                    pageId = customPage?.Id,
                    pageSlug = customPage?.Slug,
                    pageTitle = customPage?.Title,
                    siteApi = "/api/admin/site/global",
                    sectionApi = customPage is null ? "/api/admin/site/global" : $"/api/admin/site/global/pages/{customPage.Id}",
                    properties = catalog.Properties,
                    rooms = catalog.Rooms.Select(x => new
                    {
                        id = x.Room.Id,
                        name = x.Room.Name,
                        code = x.Room.Code,
                        propertyId = x.PropertyId,
                        propertyName = x.PropertyName,
                        propertySiteSlug = x.PropertySiteSlug
                    })
                });
            }

            if (!http.User.IsInRole("Admin") && !http.User.IsInRole("Manager")) return (IResult)Results.Forbid();

            var property = await resolver.ResolveAsync(siteSlug, ct);
            if (property is null) return (IResult)Results.NotFound();

            var accessible = await currentPropertyService.GetAccessibleAsync(http.User, ct);
            if (!accessible.Any(x => x.Id == property.Id)) return (IResult)Results.Forbid();

            var roomCatalog = await publicRoomContentService.GetCatalogAsync(property.Id, ct);
            CustomPageDto? propertyPage = null;
            if (!string.IsNullOrWhiteSpace(pageSlug))
            {
                propertyPage = await customPageStore.GetBySlugAsync(property.Id, pageSlug, false, ct);
                if (propertyPage is null) return (IResult)Results.NotFound();
            }
            var siteApi = $"/api/admin/properties/{property.Id}/site";
            return (IResult)Results.Ok(new
            {
                canEdit = true,
                scope = "property",
                propertyId = property.Id,
                propertyName = propertyPage?.Title ?? property.Name,
                siteSlug = property.SiteSlug,
                pageId = propertyPage?.Id,
                pageSlug = propertyPage?.Slug,
                pageTitle = propertyPage?.Title,
                siteApi,
                sectionApi = propertyPage is null ? siteApi : $"{siteApi}/pages/{propertyPage.Id}",
                properties = new[] { new { id = property.Id, name = property.Name, siteName = property.Name, siteSlug = property.SiteSlug, roomCount = roomCatalog.Rooms.Count } },
                rooms = roomCatalog.Rooms.Select(x => new { id = x.Id, name = x.Name, code = x.Code, propertyId = property.Id, propertyName = property.Name, propertySiteSlug = property.SiteSlug })
            });
        }).RequireAuthorization();

        app.MapGet("/api/public/global-branding", async (
            AppDbContext db,
            SiteContentService service,
            PublicPropertyResolver resolver,
            CancellationToken ct) =>
        {
            var properties = await resolver.GetActiveAsync(ct);
            return Results.Ok(await GlobalSiteBrandingStore.ResolveAsync(db, service, properties, ct));
        }).AllowAnonymous();

        app.MapGet("/api/public/site-shell", async (
            string? siteSlug,
            AppDbContext db,
            PublicPropertyResolver resolver,
            CancellationToken ct) =>
        {
            Guid? propertyId = null;
            if (!string.IsNullOrWhiteSpace(siteSlug))
            {
                var property = await resolver.ResolveAsync(siteSlug, ct);
                if (property is null) return Results.NotFound();
                propertyId = property.Id;
            }
            return Results.Ok(await PublicShellSettingsStore.ReadAsync(db, propertyId, ct));
        }).AllowAnonymous();

        // Website-wide code (Admin → Website chung). The layout links these with ?v=<hash>, so they can be cached long.
        app.MapGet("/site/global.css", async (HttpContext http, SiteContentService service, CancellationToken ct) =>
        {
            var code = await service.GetPublicCustomCodeAsync(ct);
            if (http.Request.Query.ContainsKey("v")) http.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            return Results.Text(code.Css, "text/css; charset=utf-8");
        }).AllowAnonymous();
        app.MapGet("/site/global.js", async (HttpContext http, SiteContentService service, CancellationToken ct) =>
        {
            var code = await service.GetPublicCustomCodeAsync(ct);
            if (http.Request.Query.ContainsKey("v")) http.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            return Results.Text(code.Js, "text/javascript; charset=utf-8");
        }).AllowAnonymous();

        MapCustomCss(app, "/site/custom.css", scoped: false);
        MapCustomCss(app, "/h/{siteSlug}/site/custom.css", scoped: true);
        MapCustomJs(app, "/site/custom.js", scoped: false);
        MapCustomJs(app, "/h/{siteSlug}/site/custom.js", scoped: true);

        return app;
    }

    private static void MapCustomCss(IEndpointRouteBuilder app, string pattern, bool scoped)
    {
        app.MapGet(pattern, async (HttpContext http, SiteContentService service, CancellationToken ct) =>
        {
            var siteSlug = scoped ? http.Request.RouteValues["siteSlug"]?.ToString() : null;
            var site = await service.GetPublicAsync(siteSlug, ct);
            return site is null
                ? Results.NotFound()
                : Results.Text(site.Settings.CustomCss, "text/css; charset=utf-8");
        }).AllowAnonymous();
    }

    private static void MapCustomJs(IEndpointRouteBuilder app, string pattern, bool scoped)
    {
        app.MapGet(pattern, async (HttpContext http, SiteContentService service, CancellationToken ct) =>
        {
            var siteSlug = scoped ? http.Request.RouteValues["siteSlug"]?.ToString() : null;
            var site = await service.GetPublicAsync(siteSlug, ct);
            return site is null
                ? Results.NotFound()
                : Results.Text(site.Settings.CustomJs, "text/javascript; charset=utf-8");
        }).AllowAnonymous();
    }

    private static IResult ToProblem(SiteContentError error)
    {
        var status = error.Code == "not_found" ? StatusCodes.Status404NotFound : StatusCodes.Status400BadRequest;
        return Results.Problem(
            statusCode: status,
            title: "Không thể cập nhật website",
            detail: error.Message,
            extensions: new Dictionary<string, object?> { ["code"] = error.Code });
    }
}
