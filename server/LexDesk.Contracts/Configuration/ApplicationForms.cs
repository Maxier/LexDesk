using System.Text.Json;

namespace LexDesk.Contracts.Configuration;

public sealed record FormComponent(string Code, string Label, string PaletteGroup, bool DefaultRequired, string[] DefaultOptions);
public sealed record FormField(string Key, string Label, string Kind, bool Required, string[]? Options);
public sealed record PublishForm(int Revision);
public sealed record SaveFormDraft(string Name, int Revision, FormField[] Fields, JsonElement? Layout = null, JsonElement? Designer = null);
public sealed record FormVersionName(int Version, string Name);
public sealed record FormSummary(Guid Id, string Name, int Revision, int Published, bool Dirty, FormVersionName[] Editions);
public sealed record FormDraft(Guid Id, string Name, int Revision, int Published, bool Dirty, FormField[] Fields, JsonElement? Layout = null, JsonElement? Designer = null);
public sealed record FormEdition(string Name, int Version, FormField[] Fields, DateTimeOffset PublishedAt, Guid PublishedBy, JsonElement? Layout = null, JsonElement? Designer = null);

