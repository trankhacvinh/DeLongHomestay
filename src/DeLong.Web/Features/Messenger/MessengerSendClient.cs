using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace DeLong.Web.Features.Messenger;

public interface IMessengerSender
{
    Task SendAsync(MessengerPageCredentials page, string psid, JsonObject message, CancellationToken ct);
    Task SendActionAsync(MessengerPageCredentials page, string psid, string action, CancellationToken ct);
}

/// <summary>Messenger Send API. Replies go out with messaging_type RESPONSE, inside the 24-hour window.</summary>
public sealed class MessengerSendClient(HttpClient http, ILogger<MessengerSendClient> logger) : IMessengerSender
{
    public const string GraphVersion = "v24.0";

    public Task SendAsync(MessengerPageCredentials page, string psid, JsonObject message, CancellationToken ct) =>
        PostAsync(page, new JsonObject
        {
            ["recipient"] = new JsonObject { ["id"] = psid },
            ["messaging_type"] = "RESPONSE",
            ["message"] = message
        }, ct);

    public Task SendActionAsync(MessengerPageCredentials page, string psid, string action, CancellationToken ct) =>
        PostAsync(page, new JsonObject
        {
            ["recipient"] = new JsonObject { ["id"] = psid },
            ["sender_action"] = action
        }, ct);

    private async Task PostAsync(MessengerPageCredentials page, JsonObject body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"https://graph.facebook.com/{GraphVersion}/{Uri.EscapeDataString(page.PageId)}/messages")
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json")
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", page.PageAccessToken);
        using var response = await http.SendAsync(request, ct);
        if (response.IsSuccessStatusCode) return;
        var error = await response.Content.ReadAsStringAsync(ct);
        logger.LogWarning("Messenger Send API returned {Status} for page {PageId}: {Error}",
            (int)response.StatusCode, page.PageId, error.Length > 500 ? error[..500] : error);
        throw new MessengerSendException((int)response.StatusCode);
    }
}

public sealed class MessengerSendException(int status) : Exception($"Messenger Send API returned HTTP {status}.")
{
    public int Status { get; } = status;
}
