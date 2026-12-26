namespace LexDesk.Contracts.Business;

public sealed record ImportRow(int RowNo, string EntryType, string OriginalNo, string Title, string Amount,
    string CaseReference, string? CaseId, string Note, string Error, string Expected = "", string? RecordId = null,
    Dictionary<string,string>? CaseFields = null);
public sealed record ImportBatchSummary(Guid Id,string FileName,DateTime CreatedAt,DateTime? CommittedAt,int RowCount,int ErrorCount);
public sealed record ImportBatch(Guid Id, string FileName, DateTime CreatedAt, DateTime? CommittedAt,
    IReadOnlyList<ImportRow> Rows);
