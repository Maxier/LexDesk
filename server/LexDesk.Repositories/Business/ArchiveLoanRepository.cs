using LexDesk.Contracts.Business;
using Npgsql;

namespace LexDesk.Repositories.Business;

internal sealed class ArchiveLoanRepository(NpgsqlDataSource source, IFileObjectStore files) : IArchiveLoanRepository
{
    private const string LoanFiles = """
         FROM oa_archive_loan l
         JOIN oa_case_file d ON (d.firm_id,d.case_id)=(l.firm_id,l.case_id) AND d.status='已冻结'
         JOIN oa_record_attachment a ON (a.firm_id,a.record_id)=(d.firm_id,d.id)
         JOIN oa_attachment f ON (f.firm_id,f.id)=(a.firm_id,a.attachment_id)
         WHERE l.id=@loan AND l.firm_id=@firm AND l.owner_id=@user AND l.status='借阅中'
           AND (coalesce(l.extra_fields->>'loanFiles','')='' OR d.id=ANY(string_to_array(l.extra_fields->>'loanFiles','、')))
           AND l.type='电子阅卷' AND l.due >= (now() AT TIME ZONE 'Asia/Hong_Kong')::date
         """;
    private NpgsqlCommand Command(string select, string suffix, Guid firm, Guid borrower, string loan)
    {
        var cmd = source.CreateCommand(select + " " + LoanFiles + " " + suffix);
        cmd.Parameters.AddWithValue("firm", firm);
        cmd.Parameters.AddWithValue("user", borrower.ToString());
        cmd.Parameters.AddWithValue("loan", loan);
        return cmd;
    }

    public async Task<IReadOnlyList<ArchiveMaterial>> FilesAsync(Guid firm, Guid borrower, string loan, CancellationToken ct)
    {
        await using var cmd = Command("SELECT f.id,f.filename,d.title", "ORDER BY d.id,a.position", firm, borrower, loan);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        List<ArchiveMaterial> files = [];
        while (await reader.ReadAsync(ct)) files.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetString(2)));
        return files;
    }

    public async Task<AttachmentFile?> DownloadAsync(Guid firm, Guid borrower, string loan, Guid file, CancellationToken ct)
    {
        await using var cmd = Command("SELECT f.filename,f.media_type,f.contents,f.object_key", "AND f.id=@id", firm, borrower, loan);
        cmd.Parameters.AddWithValue("id", file);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? new(file, reader.GetString(0), reader.GetString(1), reader.IsDBNull(3) ? new MemoryStream(reader.GetFieldValue<byte[]>(2)) : await files.OpenAsync(reader.GetString(3), ct)) : null;
    }
}
