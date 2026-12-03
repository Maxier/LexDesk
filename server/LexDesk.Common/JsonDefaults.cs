using System.Text.Json;

namespace LexDesk.Common;

public static class JsonDefaults
{
    public static JsonSerializerOptions Web { get; } = new(JsonSerializerDefaults.Web);
}
