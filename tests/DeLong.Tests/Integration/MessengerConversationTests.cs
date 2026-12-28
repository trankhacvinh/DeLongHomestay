using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using DeLong.Web.Common.Auditing;
using DeLong.Web.Common.Operations;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.AdminAi;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Customers;
using DeLong.Web.Features.Messenger;
using DeLong.Web.Features.Notifications;
using DeLong.Web.Features.Pricing;
using DeLong.Web.Features.PublicAi;
using DeLong.Web.Features.PublicBooking;
using DeLong.Web.Features.Site;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace DeLong.Tests.Integration;

[Collection("PostgreSQL integration")]
public sealed class MessengerConversationTests
{
    private const string AppId = "4242424242";
    private const string BaseUrl = "https://example.test";

    [PricingPostgreSqlFact]
    public async Task Guest_question_gets_welcome_and_ai_answer_once_per_message_id()
    {
        await using var f = await Fixture.CreateAsync(branches: 1);

        await f.Service.HandleAsync(Guest(f, "m1", "Homestay có cho mang thú cưng không?"), BaseUrl, default);
        await f.Service.HandleAsync(Guest(f, "m1", "Homestay có cho mang thú cưng không?"), BaseUrl, default);

        Assert.Equal(["typing_on"], f.Sender.Actions);
        Assert.Equal(2, f.Sender.Messages.Count);
        Assert.Contains("trợ lý tự động", (string)f.Sender.Messages[0]["text"]!);
        Assert.Equal("Vui lòng xem chính sách công khai của cơ sở.", (string)f.Sender.Messages[1]["text"]!);
        Assert.Equal(MessengerProtocol.HumanPayload, (string)f.Sender.Messages[1]["quick_replies"]![0]!["payload"]!);
        var conversation = await f.Db.MessengerConversations.AsNoTracking().SingleAsync(x => x.PageId == f.PageId);
        Assert.Equal(1, conversation.QuotaCount);
        Assert.Equal(f.Branches[0].Id, conversation.PropertyId);
        Assert.Single(f.Ai.Inputs);
    }

    [PricingPostgreSqlFact]
    public async Task Staff_reply_from_the_page_inbox_pauses_the_bot_but_its_own_echo_does_not()
    {
        await using var f = await Fixture.CreateAsync(branches: 1);

        await f.Service.HandleAsync(Echo(f, "e1", AppId), BaseUrl, default);
        var conversation = await f.Db.MessengerConversations.AsNoTracking().SingleOrDefaultAsync(x => x.PageId == f.PageId);
        Assert.True(conversation is null || conversation.BotPausedUntilUtc is null);

        await f.Service.HandleAsync(Echo(f, "e2", null), BaseUrl, default);
        await f.Service.HandleAsync(Guest(f, "m1", "Còn phòng không?"), BaseUrl, default);

        Assert.Empty(f.Sender.Messages);
        Assert.Empty(f.Ai.Inputs);
        conversation = await f.Db.MessengerConversations.AsNoTracking().SingleAsync(x => x.PageId == f.PageId);
        Assert.Equal("staff-reply", conversation.PauseReason);
        Assert.True(conversation.BotPausedUntilUtc > DateTime.UtcNow.AddHours(5));
    }

    [PricingPostgreSqlFact]
    public async Task Asking_for_a_person_pauses_the_bot_and_alerts_staff()
    {
        await using var f = await Fixture.CreateAsync(branches: 1);

        await f.Service.HandleAsync(Guest(f, "m1", "Cho mình gặp nhân viên"), BaseUrl, default);

        var reply = Assert.Single(f.Sender.Messages);
        Assert.Contains("báo nhân viên", (string)reply["text"]!);
        Assert.Empty(f.Ai.Inputs);
        var notification = await f.Db.Set<PropertyNotification>().AsNoTracking()
            .SingleAsync(x => x.PropertyId == f.Branches[0].Id && x.Type.StartsWith("messenger-handoff:"));
        Assert.Contains("Cho mình gặp nhân viên", notification.Message);
        Assert.StartsWith("https://business.facebook.com/", notification.ActionUrl);
        var conversation = await f.Db.MessengerConversations.AsNoTracking().SingleAsync(x => x.PageId == f.PageId);
        Assert.Equal("handoff", conversation.PauseReason);
    }

    [PricingPostgreSqlFact]
    public async Task Shared_page_asks_for_the_branch_then_answers_the_waiting_question()
    {
        await using var f = await Fixture.CreateAsync(branches: 2);

        await f.Service.HandleAsync(Guest(f, "m1", "Co cho dau xe o to khong?"), BaseUrl, default);

        var ask = Assert.Single(f.Sender.Messages);
        Assert.Contains("chi nhánh nào", (string)ask["text"]!);
        var choices = ask["quick_replies"]!.AsArray().Select(x => (string)x!["payload"]!).ToList();
        Assert.Equal(2, choices.Count);
        Assert.Empty(f.Ai.Inputs);

        var second = f.Branches[1];
        await f.Service.HandleAsync(new MessengerInboundEvent(f.PageId, f.Psid, f.PageId, "m2", second.Name,
            MessengerProtocol.BranchPayloadPrefix + second.Id, false, null, false, false), BaseUrl, default);

        Assert.Single(f.Ai.Inputs);
        Assert.Contains("Co cho dau xe o to khong?", f.Ai.Inputs[0]);
        var conversation = await f.Db.MessengerConversations.AsNoTracking().SingleAsync(x => x.PageId == f.PageId);
        Assert.Equal(second.Id, conversation.PropertyId);
        Assert.Null(conversation.PendingText);
    }

    [PricingPostgreSqlFact]
    public async Task Disabled_page_is_ignored()
    {
        await using var f = await Fixture.CreateAsync(branches: 1, enabled: false);

        await f.Service.HandleAsync(Guest(f, "m1", "Xin chào"), BaseUrl, default);

        Assert.Empty(f.Sender.Messages);
        Assert.False(await f.Db.MessengerConversations.AnyAsync(x => x.PageId == f.PageId));
    }

    private static MessengerInboundEvent Guest(Fixture f, string mid, string text) =>
        new(f.PageId, f.Psid, f.PageId, mid, text, null, false, null, false, false);

    private static MessengerInboundEvent Echo(Fixture f, string mid, string? appId) =>
        new(f.PageId, f.PageId, f.Psid, mid, "Dạ em chào anh/chị", null, true, appId, false, false);

    private sealed class FakeSender : IMessengerSender
    {
        public List<JsonObject> Messages { get; } = [];
        public List<string> Actions { get; } = [];
        public Task SendAsync(MessengerPageCredentials page, string psid, JsonObject message, CancellationToken ct)
        {
            Messages.Add(message);
            return Task.CompletedTask;
        }
        public Task SendActionAsync(MessengerPageCredentials page, string psid, string action, CancellationToken ct)
        {
            Actions.Add(action);
            return Task.CompletedTask;
        }
    }

    private sealed class AiHandler : HttpMessageHandler
    {
        public List<string> Inputs { get; } = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            using var document = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            var input = document.RootElement.GetProperty("input");
            Inputs.Add(input.ValueKind == JsonValueKind.String ? input.GetString()! : string.Join('\n', input.EnumerateArray()
                .SelectMany(x => x.GetProperty("content").EnumerateArray()).Select(x => x.GetProperty("text").GetString())));
            var text = JsonSerializer.Serialize(new { message = "Vui lòng xem chính sách công khai của cơ sở.", suggestedRoomCode = "", draft = (object?)null });
            return new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new
            {
                status = "completed", output = new[] { new { content = new[] { new { type = "output_text", text } } } },
                usage = new { input_tokens = 10, output_tokens = 5 }
            })) };
        }
    }

    private sealed class Fixture : IAsyncDisposable
    {
        public required AppDbContext Db { get; init; }
        public required List<Property> Branches { get; init; }
        public required MessengerConversationService Service { get; init; }
        public required FakeSender Sender { get; init; }
        public required AiHandler Ai { get; init; }
        public required HttpClient Http { get; init; }
        public required string Root { get; init; }
        public required string PageId { get; init; }
        public string Psid { get; } = Random.Shared.NextInt64(1_000_000_000, 9_999_999_999).ToString();

        public static async Task<Fixture> CreateAsync(int branches, bool enabled = true)
        {
            var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
                .UseNpgsql(Environment.GetEnvironmentVariable("DELONG_TEST_CONNECTION")).Options);
            await db.Database.MigrateAsync();
            var suffix = Guid.NewGuid().ToString("N")[..10];
            var aiProtector = new AiCredentialProtector(new EphemeralDataProtectionProvider());
            var list = Enumerable.Range(1, branches).Select(i => new Property
            {
                Code = $"MSG{i}-{suffix}", SiteSlug = $"msg{i}-{suffix}", Name = $"Chi nhánh {i} {suffix}",
                TimeZoneId = "Asia/Ho_Chi_Minh"
            }).ToList();
            db.AddRange(list);
            foreach (var property in list)
                db.PropertyAiProfiles.Add(new PropertyAiProfile { Property = property, IsEnabled = true, IsPublicAiEnabled = true,
                    Provider = AiProviderKind.OpenAi, Model = "test-model", ProtectedApiKey = aiProtector.Protect("test-only") });
            await db.SaveChangesAsync();

            var pageId = Random.Shared.NextInt64(100_000_000, 999_999_999).ToString();
            var settings = new MessengerSettingsService(db, new EphemeralDataProtectionProvider());
            foreach (var property in list)
                Assert.Null(await settings.SaveAsync(property.Id, new MessengerSettingsRequest
                {
                    Enabled = enabled, PageId = pageId, AppId = AppId, AppSecret = "secret", PageAccessToken = "token", PauseHours = 6
                }, default));

            var root = Path.Combine(Path.GetTempPath(), $"delong-messenger-{Guid.NewGuid():N}");
            var paths = new StoragePaths(root, root, new PathString("/test"), false, false, false);
            var resolver = new PublicPropertyResolver(db);
            var content = new PublicAiContentService(new SiteContentService(db, resolver), new CustomPageStore(db), paths, new ConfigurationBuilder().Build());
            var audit = new AuditService(db);
            var pricing = new PricingService(db, audit);
            var ai = new AiHandler();
            var http = new HttpClient(ai);
            var assistant = new PublicAiService(db, resolver, new AiAccessGateway(db), new AiKnowledgeSnapshotService(db),
                new AiResponseCacheService(db), new AdminAiSettingsService(db, aiProtector), new AiProviderClient(http),
                new PublicBookingService(db, new BookingService(db, new CustomerService(db), audit), resolver, pricing),
                new PublicBookingLookupService(db, resolver), new PublicAiLookupRateGuard(), pricing,
                new PublicBookingEmailLookupService(db, resolver), content);
            var sender = new FakeSender();
            var service = new MessengerConversationService(db, settings, sender, assistant,
                new BookingNotificationService(db, new NotificationRealtimeBroker(), NullLogger<BookingNotificationService>.Instance),
                NullLogger<MessengerConversationService>.Instance);
            return new() { Db = db, Branches = list, Service = service, Sender = sender, Ai = ai, Http = http,
                Root = root, PageId = pageId };
        }

        public async ValueTask DisposeAsync()
        {
            Http.Dispose();
            await Db.DisposeAsync();
            if (Directory.Exists(Root)) Directory.Delete(Root, true);
        }
    }
}
