using LexDesk.Common;

namespace LexDesk.Services.Business;

// The shared document worker has a single rendering slot. Wait before buffering a
// potentially large contract. Never replay a write or hold a database transaction here.
internal sealed class ConversionSlot : IDisposable
{
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private ConversionSlot() { }

    public static async Task<ConversionSlot> EnterAsync(CancellationToken ct)
    {
        if (!await Gate.WaitAsync(TimeSpan.FromSeconds(30), ct))
            throw new ApplicationFault(FaultKind.Unavailable, "文档处理服务繁忙，请稍后重试");
        return new ConversionSlot();
    }

    public void Dispose() => Gate.Release();
}
