using System.Text.Json;
using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Configuration;
using SqlSugar;

namespace LexDesk.Repositories.Configuration;

internal sealed class RoleRepository(ISqlSugarClient db) : IRoleRepository
{
    private const string SelectRole = """
        SELECT r.id,r.name,r.enabled,r.revision,r.description,r.directory_scope AS "DirectoryScope",r.permissions::text AS grants,
            COALESCE((SELECT jsonb_agg(t.team_id) FROM role_directory_team t WHERE t.role_id=r.id),'[]')::text AS teams,
            COALESCE((SELECT jsonb_agg(m.user_id) FROM role_member m JOIN app_user u ON u.id=m.user_id
                WHERE m.role_id=r.id AND u.deleted_at IS NULL),'[]')::text AS members
        FROM firm_role r WHERE r.firm_id=@firmId AND r.deleted_at IS NULL
        """;

    public async Task<List<FirmRole>> ListAsync(Guid firmId)
    {
        var rows = await db.Ado.SqlQueryAsync<RoleRow>(SelectRole + " ORDER BY r.name", new { firmId });
        return rows.Select(row => row.ToRole()).ToList();
    }

    public async Task<FirmRole?> FindAsync(Guid firmId, Guid id)
    {
        var rows = await db.Ado.SqlQueryAsync<RoleRow>(SelectRole + " AND r.id=@id", new { firmId, id });
        return rows.FirstOrDefault()?.ToRole();
    }

    public Task<List<MemberOption>> ListMembersAsync(Guid firmId) =>
        db.Ado.SqlQueryAsync<MemberOption>("""
            SELECT id,username,display_name AS label,enabled FROM app_user
            WHERE firm_id=@firmId AND deleted_at IS NULL ORDER BY username
            """, new { firmId });

    public Task<List<NamedOption>> ListTeamsAsync(Guid firmId) =>
        db.Ado.SqlQueryAsync<NamedOption>("SELECT id,name FROM team WHERE active AND firm_id=@firmId ORDER BY name", new { firmId });

    public async Task<bool> NameExistsAsync(Guid firmId, Guid exceptId, string name) =>
        await db.Ado.GetIntAsync("SELECT count(*) FROM firm_role WHERE firm_id=@firmId AND name=@name AND id<>@exceptId AND deleted_at IS NULL",
            new { firmId, name, exceptId }) != 0;

    public Task<int> CountMembersAsync(Guid firmId, Guid[] memberIds) =>
        db.Ado.GetIntAsync("""
            SELECT count(*) FROM app_user WHERE firm_id=@firmId AND deleted_at IS NULL
            AND id IN (SELECT jsonb_array_elements_text(CAST(@members AS jsonb))::uuid)
            """, new { firmId, members = JsonSerializer.Serialize(memberIds) });

    public Task<int> CountTeamsAsync(Guid firmId, Guid[] teamIds) =>
        db.Ado.GetIntAsync("""
            SELECT count(*) FROM team WHERE active AND firm_id=@firmId
            AND id IN (SELECT jsonb_array_elements_text(CAST(@teams AS jsonb))::uuid)
            """, new { firmId, teams = JsonSerializer.Serialize(teamIds) });

    public async Task<bool> SaveAsync(Guid firmId, FirmRole role)
    {
        var args = new
        {
            firmId, role.Id, role.Name, role.Description, role.Enabled, role.Revision, role.DirectoryScope,
            grants = JsonSerializer.Serialize(role.Permissions),
            members = JsonSerializer.Serialize(role.MemberIds),
            teams = JsonSerializer.Serialize(role.DirectoryTeamIds)
        };
        var updated = role.Revision == 0
            ? await db.Ado.ExecuteCommandAsync("""
                INSERT INTO firm_role(id,firm_id,name,description,enabled,permissions,directory_scope)
                VALUES(@Id,@firmId,@Name,@Description,@Enabled,CAST(@grants AS jsonb),@DirectoryScope)
                ON CONFLICT DO NOTHING
                """, args)
            : await db.Ado.ExecuteCommandAsync("""
                UPDATE firm_role SET name=@Name,description=@Description,enabled=@Enabled,permissions=CAST(@grants AS jsonb),
                    directory_scope=@DirectoryScope,revision=revision+1
                WHERE firm_id=@firmId AND id=@Id AND revision=@Revision AND deleted_at IS NULL
                """, args);
        if (updated != 1) return false;

        await db.Ado.ExecuteCommandAsync("DELETE FROM role_member WHERE firm_id=@firmId AND role_id=@Id", args);
        await db.Ado.ExecuteCommandAsync("""
            INSERT INTO role_member(firm_id,role_id,user_id)
            SELECT @firmId,@Id,jsonb_array_elements_text(CAST(@members AS jsonb))::uuid
            """, args);
        await db.Ado.ExecuteCommandAsync("DELETE FROM role_directory_team WHERE firm_id=@firmId AND role_id=@Id", args);
        await db.Ado.ExecuteCommandAsync("""
            INSERT INTO role_directory_team(firm_id,role_id,team_id)
            SELECT @firmId,@Id,jsonb_array_elements_text(CAST(@teams AS jsonb))::uuid
            """, args);
        return true;
    }

    public async Task<bool> DeleteAsync(Guid firmId, Guid id, int revision) =>
        await db.Ado.ExecuteCommandAsync("""
            UPDATE firm_role SET deleted_at=now(),enabled=false,revision=revision+1
            WHERE firm_id=@firmId AND id=@id AND revision=@revision AND deleted_at IS NULL
            """, new { firmId, id, revision }) == 1;

    public async Task<bool> HasActiveRoleManagerAsync(Guid firmId) =>
        await db.Ado.GetIntAsync("""
            SELECT count(*) FROM firm_role r JOIN role_member m ON m.role_id=r.id
            JOIN app_user u ON u.id=m.user_id AND u.enabled
            WHERE r.firm_id=@firmId AND r.enabled AND jsonb_exists(r.permissions,@permission)
            """, new { firmId, permission = ConfigurationPermissions.ManageRoles }) > 0;

    private sealed class RoleRow
    {
        public Guid Id { get; set; }
        public string Name { get; set; } = "";
        public bool Enabled { get; set; }
        public int Revision { get; set; }
        public string Grants { get; set; } = "[]";
        public string Members { get; set; } = "[]";
        public string DirectoryScope { get; set; } = "self";
        public string Description { get; set; } = "";
        public string Teams { get; set; } = "[]";

        public FirmRole ToRole() => new(Id, Name, Enabled, Revision, Description, DirectoryScope,
            JsonSerializer.Deserialize<Guid[]>(Teams)!, JsonSerializer.Deserialize<string[]>(Grants)!,
            JsonSerializer.Deserialize<Guid[]>(Members)!);
    }
}
