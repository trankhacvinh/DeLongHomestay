using DeLong.Web.Common.Operations;
using DeLong.Web.Features.Operations;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace DeLong.Tests;

public sealed class ResidenceDeclarationLinkStoreTests
{
    [Fact]
    public async Task Each_branch_starts_on_the_default_link_and_keeps_its_own_saved_link()
    {
        var root = Path.Combine(Path.GetTempPath(), "delong-residence-link-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new ResidenceDeclarationLinkStore(Paths(root));
            var a = Guid.NewGuid();
            var b = Guid.NewGuid();
            Assert.Equal(ResidenceDeclarationLinkStore.DefaultUrl, (await store.GetAsync(a)).Url);

            var (saved, error) = await store.SaveAsync(a, new UpdateResidenceDeclarationLinkRequest { Url = "  https://example.gov.vn/luu-tru?x=1  " });
            Assert.Null(error);
            Assert.Equal("https://example.gov.vn/luu-tru?x=1", saved!.Url);

            var reloaded = new ResidenceDeclarationLinkStore(Paths(root));
            Assert.Equal("https://example.gov.vn/luu-tru?x=1", (await reloaded.GetAsync(a)).Url);
            Assert.Equal(ResidenceDeclarationLinkStore.DefaultUrl, (await reloaded.GetAsync(b)).Url);

            (_, error) = await store.SaveAsync(a, new UpdateResidenceDeclarationLinkRequest { Url = "" });
            Assert.Null(error);
            Assert.Equal(ResidenceDeclarationLinkStore.DefaultUrl, (await store.GetAsync(a)).Url);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("http://tbltkbtt.bocongan.gov.vn/")]
    [InlineData("tbltkbtt.bocongan.gov.vn")]
    public async Task Rejects_anything_but_a_full_https_link(string url)
    {
        var root = Path.Combine(Path.GetTempPath(), "delong-residence-link-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var (link, error) = await new ResidenceDeclarationLinkStore(Paths(root)).SaveAsync(Guid.NewGuid(), new UpdateResidenceDeclarationLinkRequest { Url = url });
            Assert.Null(link);
            Assert.NotNull(error);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, true);
        }
    }

    private static StoragePaths Paths(string root) =>
        new(root, Path.Combine(root, "public"), new PathString("/uploads/rooms"), true, true, false);
}
