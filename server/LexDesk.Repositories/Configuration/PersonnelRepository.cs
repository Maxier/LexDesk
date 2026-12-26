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
                WHERE m.firm_id=u.firm_id AND m.user_id=u.id),'[]')::text AS departments,
            COALESCE((SELECT jsonb_agg(r.id ORDER BY r.id) FROM oa_business_role r
                WHERE r.firm_id=u.firm_id AND r.status<>'已删除'
                AND u.id::text=ANY(string_to_array(r."assignedMembers",'、'))),'[]')::text AS roles,
            COALESCE((SELECT jsonb_agg(r.id ORDER BY r.id) FROM oa_business_role r
                WHERE r.firm_id=u.firm_id AND r.status<>'已删除'
                AND u.id::text=ANY(string_to_array(r.extra_fields->>'excludedMembers','、'))),'[]')::text AS excludedroles,
            COALESCE((SELECT jsonb_agg(fr.id ORDER BY fr.id) FROM role_member m JOIN firm_role fr
                ON fr.id=m.role_id AND fr.firm_id=m.firm_id
                WHERE m.firm_id=u.firm_id AND m.user_id=u.id AND fr.deleted_at IS NULL),'[]')::text AS accountroles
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

    public Task<List<PersonnelRole>> ListRolesAsync(Guid firmId) =>
        db.Ado.SqlQueryAsync<PersonnelRole>("""
            SELECT id,title AS name,status='启用' AS enabled FROM oa_business_role
            WHERE firm_id=@firmId AND status<>'已删除' ORDER BY title
            """, new { firmId });

    public async Task InitializeDefaultsAsync(Guid firmId, string rows) =>
        await db.Ado.ExecuteCommandAsync("""
            INSERT INTO oa_workspace(firm_id) VALUES(@firmId) ON CONFLICT DO NOTHING;
            SELECT oa_write_record(@firmId,doc) FROM jsonb_array_elements(CAST(@rows AS jsonb)) doc
            WHERE NOT EXISTS (SELECT FROM oa_record WHERE firm_id=@firmId AND id=doc->>'id')
            """, new { firmId, rows });

    public async Task UpdateRolesAsync(Guid firmId, Guid id, string[] changed, string[] assigned, string[] excluded) =>
        await db.Ado.ExecuteCommandAsync("""
            UPDATE oa_business_role SET
                "assignedMembers"=oa_set_role_member("assignedMembers",@userId,jsonb_exists(CAST(@assigned AS jsonb),id)),
                extra_fields=jsonb_set(extra_fields,'{excludedMembers}',to_jsonb(oa_set_role_member(
                    extra_fields->>'excludedMembers',@userId,jsonb_exists(CAST(@excluded AS jsonb),id))))
            WHERE firm_id=@firmId AND id IN (SELECT jsonb_array_elements_text(CAST(@changed AS jsonb)))
            """, new { firmId, userId = id.ToString(), assigned = JsonSerializer.Serialize(assigned),
                excluded = JsonSerializer.Serialize(excluded), changed = JsonSerializer.Serialize(changed) });

    public async Task<bool> HasBusinessRoleManagerAsync(Guid firmId) =>
        await db.Ado.GetIntAsync("""
            SELECT count(*) FROM (
                SELECT m.user_id FROM wf_business_members m
                JOIN app_user u ON u.firm_id=m.firm_id AND u.id=m.user_id
                JOIN oa_business_role r ON r.firm_id=m.firm_id AND r.id=m.business_key
                WHERE m.firm_id=@firmId AND u.enabled AND u.deleted_at IS NULL AND 'roles'=ANY(string_to_array(r.menus,'、'))
                GROUP BY m.user_id
                HAVING bool_or('配置'=ANY(string_to_array(r.actions,'、')) AND
                           (r."pageOps"->'roles' IS NULL OR jsonb_exists(r."pageOps"->'roles','配置')))
                   AND bool_or('编辑'=ANY(string_to_array(r.actions,'、')) AND
                           (r."pageOps"->'roles' IS NULL OR jsonb_exists(r."pageOps"->'roles','编辑')))
            ) managers
            """, new { firmId }) != 0;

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
        public string Roles { get; set; } = "[]";
        public string ExcludedRoles { get; set; } = "[]";
        public string AccountRoles { get; set; } = "[]";
        public string Phone { get; set; } = "";

        public PersonnelEntry ToEntry() =>
            new(Id, Username, DisplayName, Enabled, Revision, JsonSerializer.Deserialize<Guid[]>(Departments)!, Phone.Length == 0 ? null : Phone,
                JsonSerializer.Deserialize<string[]>(Roles), JsonSerializer.Deserialize<Guid[]>(AccountRoles), JsonSerializer.Deserialize<string[]>(ExcludedRoles));
    }
}
