using System.Text.Json;
using LexDesk.Contracts.Configuration;
using Npgsql;
using SqlSugar;

namespace LexDesk.Repositories.Configuration;

internal sealed class PersonnelRepository(ISqlSugarClient db) : IPersonnelRepository
{
    private const string SelectPerson = """
        SELECT u.id,u.username,u.display_name AS "DisplayName",u.enabled,u.revision,u.office_phone AS phone,
            COALESCE((SELECT jsonb_agg(m.team_id ORDER BY m.team_id) FROM team_member m
                WHERE m.firm_id=u.firm_id AND m.user_id=u.id),'[]')::text AS departments
        FROM app_user u WHERE u.firm_id=@firmId AND u.deleted_at IS NULL
        """;

    public async Task<List<PersonnelEntry>> ListAsync(Guid firmId)
    {
        var rows = await db.Ado.SqlQueryAsync<PersonnelRow>(SelectPerson + " ORDER BY u.username", new { firmId });
        return rows.Select(row => row.ToEntry()).ToList();
    }

    public async Task<PersonnelEntry?> FindAsync(Guid firmId, Guid id)
    {
        var rows = await db.Ado.SqlQueryAsync<PersonnelRow>(SelectPerson + " AND u.id=@id", new { firmId, id });
        return rows.FirstOrDefault()?.ToEntry();
    }

    public async Task<bool> UsernameExistsAsync(Guid exceptId, string username) =>
        await db.Ado.GetIntAsync("SELECT count(*) FROM app_user WHERE username=@username AND id<>@exceptId",
            new { username, exceptId }) > 0;

    public async Task<bool> SaveAsync(Guid firmId, PersonnelEntry person, string? passwordHash)
    {
        var args = new
        {
            firmId, person.Id, person.Username, person.DisplayName, person.Enabled, person.Revision,
            stamp = Guid.NewGuid(), passwordHash, resetPassword = passwordHash is not null,
            phone = person.Phone ?? "", updatePhone = person.Phone is not null,
            departments = JsonSerializer.Serialize(person.DepartmentIds)
        };

        int updated;
        try
        {
            updated = person.Revision == 0
                ? await db.Ado.ExecuteCommandAsync("""
                    INSERT INTO app_user(id,firm_id,username,display_name,enabled,password_hash,security_stamp,office_phone)
                    VALUES(@Id,@firmId,@Username,@DisplayName,@Enabled,@passwordHash,@stamp,@phone)
                    ON CONFLICT DO NOTHING
                    """, args)
                : await db.Ado.ExecuteCommandAsync("""
                    UPDATE app_user SET username=@Username,display_name=@DisplayName,enabled=@Enabled,
                        office_phone=CASE WHEN @updatePhone THEN @phone ELSE office_phone END,
                        password_hash=COALESCE(@passwordHash,password_hash),revision=revision+1,
                        security_stamp=CASE WHEN username<>@Username OR enabled<>@Enabled OR @resetPassword
                            THEN @stamp ELSE security_stamp END
                    WHERE firm_id=@firmId AND id=@Id AND revision=@Revision AND deleted_at IS NULL
                    """, args);
        }
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UniqueViolation &&
            error.ConstraintName == "app_user_username_key")
        {
            return false;
        }

        if (updated != 1) return false;
        await db.Ado.ExecuteCommandAsync("DELETE FROM team_member WHERE firm_id=@firmId AND user_id=@Id", args);
        await db.Ado.ExecuteCommandAsync("""
            INSERT INTO team_member(firm_id,user_id,team_id)
            SELECT @firmId,@Id,jsonb_array_elements_text(CAST(@departments AS jsonb))::uuid
            """, args);
        return true;
    }

    public async Task<bool> DeleteAsync(Guid firmId, Guid id, int revision) =>
        await db.Ado.ExecuteCommandAsync("""
            UPDATE app_user SET deleted_at=now(),enabled=false,security_stamp=@stamp,revision=revision+1
            WHERE firm_id=@firmId AND id=@id AND revision=@revision AND deleted_at IS NULL
            """, new { firmId, id, revision, stamp = Guid.NewGuid() }) == 1;

    private sealed class PersonnelRow
    {
        public Guid Id { get; set; }
        public string Username { get; set; } = "";
        public string DisplayName { get; set; } = "";
        public bool Enabled { get; set; }
        public int Revision { get; set; }
        public string Departments { get; set; } = "[]";
        public string Phone { get; set; } = "";

        public PersonnelEntry ToEntry() =>
            new(Id, Username, DisplayName, Enabled, Revision, JsonSerializer.Deserialize<Guid[]>(Departments)!, Phone.Length == 0 ? null : Phone);
    }
}
