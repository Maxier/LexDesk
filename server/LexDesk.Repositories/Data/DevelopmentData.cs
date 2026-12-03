using Npgsql;

namespace LexDesk.Repositories.Data;

internal static class DevelopmentData
{
    public static async Task SeedAsync(NpgsqlDataSource source, string administratorHash, string lawyerHash)
    {
        await using var connection = await source.OpenConnectionAsync();
        await using var tx = await connection.BeginTransactionAsync();
        var firmId = Guid.Parse("766abca2-7d26-42c1-b32e-baf7a55ea700");
        await using var createFirm = new NpgsqlCommand("""
            INSERT INTO law_firm (id, name) VALUES (@firm, '试点演示律所') ON CONFLICT (id) DO NOTHING
            """, connection, tx);
        createFirm.Parameters.AddWithValue("firm", firmId);
        var firstSeed = await createFirm.ExecuteNonQueryAsync() == 1;

        foreach (var (suffix, name, team, hash) in new[]
        {
            ("a", "演示律师甲", "民商事团队", administratorHash),
            ("b", "演示律师乙", "刑事团队", lawyerHash)
        })
        {
            var username = suffix == "a" ? "admin" : "lawyer.b";
            await using var cmd = new NpgsqlCommand("""
                UPDATE app_user SET username=@username,password_hash=@hash,security_stamp=@stamp
                WHERE firm_id=@firm AND username='lawyer.a' AND @username='admin'
                    AND display_name=@name AND revision=1 AND deleted_at IS NULL
                    AND NOT EXISTS (SELECT 1 FROM app_user WHERE username='admin');
                INSERT INTO team (id, firm_id, name) VALUES (@team, @firm, @teamName) ON CONFLICT (id) DO NOTHING;
                WITH created AS (
                    INSERT INTO app_user (id, firm_id, username, display_name, password_hash, security_stamp)
                    SELECT @id, @firm, @username, @name, @hash, @stamp WHERE @firstSeed
                    ON CONFLICT (username) DO NOTHING RETURNING id, firm_id
                )
                INSERT INTO team_member (firm_id,user_id,team_id) SELECT firm_id,id,@team FROM created;
                """, connection, tx);
            cmd.Parameters.AddWithValue("firm", firmId);
            cmd.Parameters.AddWithValue("firstSeed", firstSeed);
            cmd.Parameters.AddWithValue("team", Guid.Parse("766abca2-7d26-42c1-b32e-baf7a55ea70" + (suffix == "a" ? "1" : "2")));
            cmd.Parameters.AddWithValue("teamName", team);
            cmd.Parameters.AddWithValue("id", Guid.NewGuid());
            cmd.Parameters.AddWithValue("username", username);
            cmd.Parameters.AddWithValue("name", name);
            cmd.Parameters.AddWithValue("hash", hash);
            cmd.Parameters.AddWithValue("stamp", Guid.NewGuid());
            await cmd.ExecuteNonQueryAsync();
        }
        // Seed memberships only when the role itself is first created. Later edits survive restarts.
        await using var config = new NpgsqlCommand("""
            WITH created AS (
                INSERT INTO firm_role(id,firm_id,name,enabled,permissions) VALUES
                ('21bb495a-8a4b-469c-82ac-f001bad00001',@firm,'配置管理员',true,'["roles.manage","flows.edit","flows.publish","oa.director"]'),
                ('21bb495a-8a4b-469c-82ac-f001bad00002',@firm,'受案审查员',true,'["oa.reviewer"]')
                ON CONFLICT DO NOTHING RETURNING id,firm_id
            )
            INSERT INTO role_member(firm_id,role_id,user_id)
            SELECT c.firm_id,c.id,u.id FROM created c JOIN app_user u ON u.firm_id=c.firm_id
            AND u.username=CASE c.id WHEN '21bb495a-8a4b-469c-82ac-f001bad00001' THEN 'admin' ELSE 'lawyer.b' END;
            INSERT INTO flow_template(id,firm_id,name,graph)
            VALUES ('21bb495a-8a4b-469c-82ac-f001bad00003',@firm,'受案审批',
              '{"nodes":[{"id":"start","kind":"start","label":"提交受案","x":0,"y":90},
              {"id":"review","kind":"approval","label":"受案审查","roleId":"21bb495a-8a4b-469c-82ac-f001bad00002","x":260,"y":90},
              {"id":"end","kind":"end","label":"完成登记","x":520,"y":90}],
              "edges":[{"source":"start","target":"review","branch":""},{"source":"review","target":"end","branch":""}]}')
            ON CONFLICT DO NOTHING;
            WITH starter AS (
                INSERT INTO flow_template(id,firm_id,name,graph,published,dirty)
                SELECT '21bb495a-8a4b-469c-82ac-f001bad00004',@firm,'项目审批',
                  '{"business":"项目审批","nodes":[{"id":"start","kind":"start","label":"提交项目事项","x":0,"y":90},
                  {"id":"review","kind":"approval","label":"项目复核","roleIds":["21bb495a-8a4b-469c-82ac-f001bad00001","21bb495a-8a4b-469c-82ac-f001bad00002"],"excludeApplicant":true,"x":260,"y":90},
                  {"id":"end","kind":"end","label":"审核完成","x":520,"y":90}],
                  "edges":[{"source":"start","target":"review","branch":""},{"source":"review","target":"end","branch":""}]}'::jsonb,1,false
                WHERE NOT EXISTS (SELECT FROM wf_business_binding WHERE firm_id=@firm AND business='项目审批')
                  AND EXISTS (SELECT FROM app_user WHERE firm_id=@firm AND username='admin')
                ON CONFLICT DO NOTHING RETURNING id,firm_id,name,graph
            ), edition AS (
                INSERT INTO flow_version(firm_id,flow_id,version,name,graph,published_by)
                SELECT s.firm_id,s.id,1,s.name,s.graph,u.id FROM starter s JOIN app_user u ON u.firm_id=s.firm_id AND u.username='admin'
                RETURNING firm_id,flow_id,version
            ) SELECT wf_activate(firm_id,flow_id,version) FROM edition;
            """,connection,tx);
        config.Parameters.AddWithValue("firm", firmId);
        await config.ExecuteNonQueryAsync();
        await tx.CommitAsync();
    }
}
