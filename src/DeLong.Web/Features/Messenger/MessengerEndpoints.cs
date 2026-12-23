using System.Collections.Concurrent;
using System.Threading.Channels;
using DeLong.Web.Common.Security;

namespace DeLong.Web.Features.Messenger;

public sealed record MessengerWorkItem(MessengerInboundEvent Event, string BaseUrl);

/// <summary>Webhook calls are acknowledged at once; events are answered here in the background.</summary>
public sealed class MessengerInbox
{
    private readonly Channel<MessengerWorkItem> channel = Channel.CreateBounded<MessengerWorkItem>(
        new BoundedChannelOptions(2000) { FullMode = BoundedChannelFullMode.DropOldest });

    public bool TryEnqueue(MessengerWorkItem item) => channel.Writer.TryWrite(item);
    public ChannelReader<MessengerWorkItem> Reader => channel.Reader;
}

public sealed class MessengerWorker(MessengerInbox inbox, IServiceScopeFactory scopes, ILogger<MessengerWorker> logger)
    : BackgroundService
{
    private const int Parallelism = 4;
    // One guest's messages are answered in order; different guests run side by side.
    private readonly ConcurrentDictionary<string, SemaphoreSlim> gates = new(StringComparer.Ordinal);

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        Task.WhenAll(Enumerable.Range(0, Parallelism).Select(_ => RunAsync(stoppingToken)));

    private async Task RunAsync(CancellationToken stoppingToken)
    {
        await foreach (var item in inbox.Reader.ReadAllAsync(stoppingToken))
        {
            var key = item.Event.PageId + ":" + item.Event.GuestId;
            var gate = gates.GetOrAdd(key, _ => new SemaphoreSlim(1, 1));
            await gate.WaitAsync(stoppingToken);
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(90));
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<MessengerConversationService>()
                    .HandleAsync(item.Event, item.BaseUrl, timeout.Token);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                logger.LogError(ex, "Could not handle Messenger event for page {PageId}.", item.Event.PageId);
            }
            finally
            {
                gate.Release();
                if (gate.CurrentCount == 1 && gates.Count > 5000) gates.TryRemove(key, out _);
            }
        }
    }
}

public static class MessengerEndpoints
{
    private const int MaxBodyBytes = 256 * 1024;

    public static IEndpointRouteBuilder MapMessengerEndpoints(this IEndpointRouteBuilder app)
    {
        // Facebook's one-time subscription check.
        app.MapGet(MessengerSettingsService.WebhookPath, async (HttpContext http, MessengerSettingsService settings, CancellationToken ct) =>
        {
            var query = http.Request.Query;
            var token = query["hub.verify_token"].ToString();
            if (query["hub.mode"] != "subscribe" || token.Length is 0 or > 80 ||
                !await settings.IsKnownVerifyTokenAsync(token, ct))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            var challenge = query["hub.challenge"].ToString();
            return challenge.Length is > 0 and <= 200 ? Results.Text(challenge) : Results.BadRequest();
        }).AllowAnonymous().RequireRateLimiting("messenger-webhook");

        app.MapPost(MessengerSettingsService.WebhookPath, async (HttpContext http, MessengerSettingsService settings,
            MessengerInbox inbox, ILoggerFactory loggers, CancellationToken ct) =>
        {
            if (http.Request.ContentLength is > MaxBodyBytes) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            using var buffer = new MemoryStream();
            await http.Request.Body.CopyToAsync(buffer, ct);
            if (buffer.Length > MaxBodyBytes) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            var body = buffer.ToArray();

            var pageIds = MessengerProtocol.ReadPageIds(body);
            if (pageIds.Count == 0) return Results.Ok();
            var signature = http.Request.Headers["X-Hub-Signature-256"].ToString();
            var verified = new HashSet<string>(StringComparer.Ordinal);
            foreach (var pageId in pageIds)
            {
                var page = await settings.GetCredentialsAsync(pageId, ct);
                if (page is not null && MessengerProtocol.IsValidSignature(body, signature, page.AppSecret)) verified.Add(pageId);
            }
            if (verified.Count == 0) return Results.StatusCode(StatusCodes.Status403Forbidden);

            // Buttons in replies must point back at the site Facebook just called.
            var baseUrl = "https://" + http.Request.Host.Value;
            foreach (var e in MessengerProtocol.Parse(body).Where(x => verified.Contains(x.PageId)))
                if (!inbox.TryEnqueue(new MessengerWorkItem(e, baseUrl)))
                    loggers.CreateLogger("Messenger").LogWarning("Messenger inbox is full; an event was dropped.");
            return Results.Ok();
        }).AllowAnonymous().RequireRateLimiting("messenger-webhook");

        var admin = app.MapGroup("/api/admin/properties/{propertyId:guid}/messenger")
            .RequireAuthorization("ManageRooms").AddEndpointFilter<PropertyAccessFilter>();
        admin.MapGet("/settings", async (Guid propertyId, MessengerSettingsService service, CancellationToken ct) =>
            Results.Ok(await service.GetAsync(propertyId, ct)));
        admin.MapPut("/settings", async (Guid propertyId, MessengerSettingsRequest request, MessengerSettingsService service, CancellationToken ct) =>
        {
            var error = await service.SaveAsync(propertyId, request, ct);
            return error is null ? Results.Ok(await service.GetAsync(propertyId, ct)) : Results.Problem(error, statusCode: 400);
        }).AddEndpointFilter<ApiAntiforgeryFilter>()
        // The Page token speaks for the business on Facebook: Admin only, like payment settings.
        .RequireAuthorization("ManagePaymentSettings");
        return app;
    }
}
