using LexDesk.Contracts.Configuration;
using LexDesk.Entities.Identity;
using SqlSugar;

namespace LexDesk.Repositories.Configuration;

internal sealed class DirectoryRepository(ISqlSugarClient db) : IDirectoryRepository
{
    public Task<List<MemberOption>> ListVisibleMembersAsync(Account actor) =>
        db.Ado.SqlQueryAsync<MemberOption>("""
            SELECT u.id,u.username,u.display_name AS label
            FROM app_user u
            WHERE u.firm_id=@FirmId AND u.enabled AND EXISTS (
                SELECT 1 FROM role_member mine JOIN firm_role r ON r.id=mine.role_id AND r.firm_id=mine.firm_id
                WHERE mine.firm_id=@FirmId AND mine.user_id=@Id AND r.enabled AND jsonb_exists(r.permissions,@permission)
                AND (r.directory_scope='firm' OR u.id=@Id OR (
                    r.directory_scope='custom' AND EXISTS (
                        SELECT 1 FROM role_directory_team scoped
                        JOIN team_member peer ON peer.firm_id=scoped.firm_id AND peer.team_id=scoped.team_id
                        WHERE scoped.role_id=r.id AND scoped.firm_id=@FirmId AND peer.user_id=u.id
                    )
                ) OR (
                    r.directory_scope='team' AND EXISTS (
                        SELECT 1 FROM team_member t JOIN team_member peer ON peer.team_id=t.team_id AND peer.firm_id=t.firm_id
                        WHERE t.firm_id=@FirmId AND t.user_id=@Id AND peer.user_id=u.id
                    )
                ))
            ) ORDER BY u.username
            """, new { actor.FirmId, actor.Id, permission = ConfigurationPermissions.ReadDirectory });
}
